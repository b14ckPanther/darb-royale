import * as THREE from 'three';
import type { Game } from './game';
import type { Combatant } from '../entities/combatant';
import { AMMO_INFO, makeWeapon, WEAPONS, type AmmoType, type WeaponId, type WeaponInst } from './weapons';
import type { LootSpot } from '../world/kit';
import { PAL } from '../world/materials';
import { PROJECTS } from '../config/projects';
import { logoMat } from '../world/brand';

export type LootItem =
  | { kind: 'weapon'; weapon: WeaponInst }
  | { kind: 'ammo'; type: AmmoType; amount: number }
  | { kind: 'heal'; count: number }
  | { kind: 'armor'; amount: number };

export interface LootDrop {
  id: number;
  item: LootItem;
  pos: THREE.Vector3; // resting position (on the ground)
  group: THREE.Group;
  taken: boolean;
  phase: number;
  /** Pop-out animation from caches / eliminations. */
  vel: THREE.Vector3 | null;
  color: number;
  label: string;
  slot: number; // index into the instanced glow meshes
}

export interface Cache {
  pos: THREE.Vector3;
  opened: boolean;
  lid: THREE.Mesh;
  glow: THREE.Mesh;
  building: number;
}

/** Which extra weapon types are in the loot pool (enabled once the stretch weapons are in). */
export const lootConfig = { extraWeapons: true };

const itemMats = {
  dark: new THREE.MeshStandardMaterial({ color: 0x18221e, metalness: 0.7, roughness: 0.4 }),
  shell: new THREE.MeshStandardMaterial({ color: 0x2c4a3d, metalness: 0.5, roughness: 0.5 }),
  plate: new THREE.MeshStandardMaterial({ color: 0x3c6b78, metalness: 0.8, roughness: 0.3 }),
  brass: new THREE.MeshStandardMaterial({ color: 0xd2a04a, metalness: 1, roughness: 0.3 }),
};
const glowOf = (() => {
  const cache = new Map<number, THREE.MeshStandardMaterial>();
  return (color: number) => {
    let m = cache.get(color);
    if (!m) cache.set(color, (m = new THREE.MeshStandardMaterial({ color: 0, emissive: color, emissiveIntensity: 3 })));
    return m;
  };
})();

function ammoModel(type: AmmoType): THREE.Group {
  const g = new THREE.Group();
  const col = AMMO_INFO[type].color;
  if (type === 'shell') {
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.16, 10), itemMats.shell);
      c.position.set((i - 1) * 0.085, 0.08, 0);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.03, 10), glowOf(col));
      cap.position.set((i - 1) * 0.085, 0.16, 0);
      g.add(c, cap);
    }
  } else {
    const w = type === 'rocket' ? 0.14 : 0.2, h = type === 'core' ? 0.2 : 0.13;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.12), itemMats.dark);
    body.position.y = h / 2;
    const strip = new THREE.Mesh(new THREE.BoxGeometry(w + 0.005, h * 0.3, 0.125), glowOf(col));
    strip.position.y = h * 0.55;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(w * 0.6, 0.02, 0.08), itemMats.brass);
    cap.position.y = h + 0.01;
    g.add(body, strip, cap);
  }
  return g;
}

function healModel(): THREE.Group {
  const g = new THREE.Group();
  const can = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.24, 14), itemMats.dark);
  can.position.y = 0.12;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.078, 0.09, 14), glowOf(PAL.mint));
  band.position.y = 0.13;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.075, 0.05, 14), itemMats.brass);
  cap.position.y = 0.265;
  g.add(can, band, cap);
  return g;
}

function armorModel(big: boolean): THREE.Group {
  const g = new THREE.Group();
  const shape = new THREE.Shape();
  shape.moveTo(-0.17, 0.3); shape.lineTo(0.17, 0.3); shape.lineTo(0.2, 0.12); shape.lineTo(0.13, -0.02); shape.lineTo(-0.13, -0.02); shape.lineTo(-0.2, 0.12);
  shape.closePath();
  const plate = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.045, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 1 }), big ? itemMats.brass : itemMats.plate);
  plate.position.set(0, 0.03, -0.02);
  const core = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.07), glowOf(big ? PAL.gold : 0x8fe6ff));
  core.position.set(0, 0.19, 0.01);
  g.add(plate, core);
  return g;
}

function describe(item: LootItem): { label: string; color: number } {
  switch (item.kind) {
    case 'weapon': return { label: `${item.weapon.gilded ? 'Gilded ' : ''}${item.weapon.def.name}`, color: item.weapon.gilded ? 0xffe08a : item.weapon.def.color };
    case 'ammo': return { label: `${AMMO_INFO[item.type].name} ×${item.amount}`, color: AMMO_INFO[item.type].color };
    case 'heal': return { label: item.count > 1 ? `Mend gel ×${item.count}` : 'Mend gel', color: PAL.mint };
    case 'armor': return { label: item.amount >= 100 ? 'Aegis vest' : 'Aegis plate', color: item.amount >= 100 ? PAL.gold : 0x8fe6ff };
  }
}

const MAX_DROPS = 260;

export class LootSystem {
  drops: LootDrop[] = [];
  caches: Cache[] = [];
  private nextId = 1;
  private root = new THREE.Group();
  private beams: THREE.InstancedMesh;
  private discs: THREE.InstancedMesh;
  private free: number[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();
  private time = 0;

  constructor(private game: Game) {
    this.root.name = 'fx:loot';
    game.engine.scene.add(this.root);
    // vertical light shafts + ground discs so loot reads from across a street
    const beamGeo = new THREE.PlaneGeometry(1, 1);
    beamGeo.translate(0, 0.5, 0);
    const beamMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vColor;
        void main(){ vUv = uv; vColor = instanceColor;
          // cylindrical billboard: keep the shaft upright, turn it to face the camera
          vec3 origin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), 1.0);
          vec3 toCam = cameraPosition - origin; toCam.y = 0.0; toCam = normalize(toCam);
          vec3 right = vec3(toCam.z, 0.0, -toCam.x);
          vec3 p = origin + right * position.x * sc.x + vec3(0.0, position.y * sc.y, 0.0);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: /* glsl */ `varying vec2 vUv; varying vec3 vColor;
        void main(){ float x = clamp(1.0 - abs(vUv.x - 0.5) * 2.0, 0.0, 1.0); float a = pow(x, 2.5) * pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.6) * 0.5;
          gl_FragColor = vec4(vColor * a, a); }`,
    });
    this.beams = new THREE.InstancedMesh(beamGeo, beamMat, MAX_DROPS);
    this.beams.name = 'fx:loot-beams';
    this.beams.frustumCulled = false;
    this.beams.renderOrder = 5;
    const discGeo = new THREE.CircleGeometry(0.5, 20);
    discGeo.rotateX(-Math.PI / 2);
    const discMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vColor;
        void main(){ vUv = uv; vColor = instanceColor; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `varying vec2 vUv; varying vec3 vColor;
        void main(){ float d = length(vUv - 0.5) * 2.0; float a = (smoothstep(1.0, 0.75, d) * smoothstep(0.55, 0.8, d) * 0.9 + max(1.0 - d, 0.0) * 0.25) * step(d, 1.0);
          gl_FragColor = vec4(vColor * a, a); }`,
    });
    this.discs = new THREE.InstancedMesh(discGeo, discMat, MAX_DROPS);
    this.discs.name = 'fx:loot-discs';
    this.discs.frustumCulled = false;
    this.discs.renderOrder = 4;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MAX_DROPS; i++) {
      this.beams.setMatrixAt(i, zero);
      this.discs.setMatrixAt(i, zero);
      this.beams.setColorAt(i, this.c.set(0xffffff));
      this.discs.setColorAt(i, this.c.set(0xffffff));
      this.free.push(MAX_DROPS - 1 - i);
    }
    game.engine.scene.add(this.beams, this.discs);
  }

  // ---------------------------------------------------------------- spawning

  spawn(item: LootItem, pos: THREE.Vector3, pop?: THREE.Vector3): LootDrop | null {
    const slot = this.free.pop();
    if (slot === undefined) return null;
    const group = new THREE.Group();
    let model: THREE.Object3D;
    if (item.kind === 'weapon') {
      model = item.weapon.model;
      model.removeFromParent();
      model.rotation.set(0, 0, 0.35);
      model.position.set(0, 0, 0.12);
      model.scale.setScalar(1.15);
    } else if (item.kind === 'ammo') model = ammoModel(item.type);
    else if (item.kind === 'heal') model = healModel();
    else model = armorModel(item.amount >= 100);
    if (item.kind !== 'weapon') model.scale.setScalar(1.5);
    group.add(model);
    const { label, color } = describe(item);
    const drop: LootDrop = {
      id: this.nextId++, item, pos: pos.clone(), group, taken: false, phase: Math.random() * 6,
      vel: pop ? pop.clone() : null, color, label, slot,
    };
    group.position.copy(pos);
    this.root.add(group);
    this.drops.push(drop);
    const tall = item.kind === 'weapon' ? (item.weapon.gilded ? 5.5 : 3.6) : 1.6;
    const wide = item.kind === 'weapon' ? 0.5 : 0.3;
    this.c.set(color).multiplyScalar(item.kind === 'weapon' ? 1.6 : 1.1);
    this.beams.setColorAt(slot, this.c);
    this.discs.setColorAt(slot, this.c);
    drop.group.userData.tall = tall;
    drop.group.userData.wide = wide;
    this.placeGlow(drop);
    this.beams.instanceColor!.needsUpdate = true;
    this.discs.instanceColor!.needsUpdate = true;
    return drop;
  }

  private placeGlow(d: LootDrop) {
    const u = d.group.userData;
    this.m.compose(this.v.set(d.pos.x, d.pos.y + 0.05, d.pos.z), this.q.identity(), this.s.set(u.wide, u.tall, 1));
    this.beams.setMatrixAt(d.slot, this.m);
    this.m.compose(this.v.set(d.pos.x, d.pos.y + 0.03, d.pos.z), this.q.identity(), this.s.set(u.wide * 2.6, 1, u.wide * 2.6));
    this.discs.setMatrixAt(d.slot, this.m);
    this.beams.instanceMatrix.needsUpdate = true;
    this.discs.instanceMatrix.needsUpdate = true;
  }

  private remove(d: LootDrop) {
    d.taken = true;
    d.group.removeFromParent();
    this.m.makeScale(0, 0, 0);
    this.beams.setMatrixAt(d.slot, this.m);
    this.discs.setMatrixAt(d.slot, this.m);
    this.beams.instanceMatrix.needsUpdate = true;
    this.discs.instanceMatrix.needsUpdate = true;
    this.free.push(d.slot);
    const i = this.drops.indexOf(d);
    if (i >= 0) this.drops.splice(i, 1);
  }

  private rollWeapon(tier: number): WeaponId {
    const r = this.game.rng.next();
    const extra = lootConfig.extraWeapons;
    if (tier === 0) return extra ? (r < 0.42 ? 'carbine' : r < 0.72 ? 'scatter' : 'smg') : r < 0.58 ? 'carbine' : 'scatter';
    if (tier === 1) {
      if (extra) return r < 0.28 ? 'carbine' : r < 0.5 ? 'scatter' : r < 0.7 ? 'smg' : r < 0.92 ? 'lance' : 'launcher';
      return r < 0.38 ? 'carbine' : r < 0.68 ? 'scatter' : 'lance';
    }
    if (extra) return r < 0.34 ? 'lance' : r < 0.58 ? 'carbine' : r < 0.78 ? 'launcher' : 'scatter';
    return r < 0.45 ? 'lance' : r < 0.75 ? 'carbine' : 'scatter';
  }

  private scatterAround(p: THREE.Vector3, r: number): THREE.Vector3 {
    const a = this.game.rng.next() * Math.PI * 2;
    return new THREE.Vector3(p.x + Math.cos(a) * r, p.y, p.z + Math.sin(a) * r);
  }

  /** Lay out the match's loot from the district's spots. Best loot is inside buildings. */
  spawnInitial(spots: LootSpot[]) {
    const rng = this.game.rng;
    let streetWeapons = 0;
    for (const s of spots) {
      const p = s.pos.clone();
      if (s.tier === 2) { this.addCache(p, s.building ?? -1); continue; }
      p.y = this.game.physics.groundY(p.x, p.z, p.y + 1.2) + 0.02;
      const r = rng.next();
      if (s.tier === 0) {
        // keep enough guns on the street that nobody is unarmed for long
        const forceWeapon = streetWeapons < 14 && rng.chance(0.5);
        if (forceWeapon || r < 0.3) {
          const id = this.rollWeapon(0);
          this.spawn({ kind: 'weapon', weapon: makeWeapon(id) }, p);
          this.spawn({ kind: 'ammo', type: WEAPONS[id].ammoType, amount: AMMO_INFO[WEAPONS[id].ammoType].pack }, this.scatterAround(p, 0.7));
          streetWeapons++;
        } else if (r < 0.62) {
          const type: AmmoType = rng.chance(0.6) ? 'cell' : rng.chance(0.6) ? 'shell' : 'core';
          this.spawn({ kind: 'ammo', type, amount: AMMO_INFO[type].pack }, p);
        } else if (r < 0.82) this.spawn({ kind: 'heal', count: 1 }, p);
        else this.spawn({ kind: 'armor', amount: 50 }, p);
      } else {
        if (r < 0.5) {
          const id = this.rollWeapon(1);
          this.spawn({ kind: 'weapon', weapon: makeWeapon(id, rng.chance(0.15)) }, p);
          this.spawn({ kind: 'ammo', type: WEAPONS[id].ammoType, amount: AMMO_INFO[WEAPONS[id].ammoType].pack * 2 }, this.scatterAround(p, 0.75));
        } else if (r < 0.7) this.spawn({ kind: 'armor', amount: rng.chance(0.4) ? 100 : 50 }, p);
        else if (r < 0.88) this.spawn({ kind: 'heal', count: 2 }, p);
        else {
          const type: AmmoType = rng.chance(0.5) ? 'cell' : rng.chance(0.5) ? 'core' : 'shell';
          this.spawn({ kind: 'ammo', type, amount: AMMO_INFO[type].pack * 2 }, p);
        }
      }
    }
  }

  // ---------------------------------------------------------------- caches (best loot, inside buildings)

  private addCache(pos: THREE.Vector3, building: number) {
    // The chest body (and its collider) belongs to the building; this is only the lid shell on top of it.
    // Each cache is themed to its project: lid light in the project's colour, its mark on the lid.
    const proj = PROJECTS[building];
    const accent = proj?.accent ?? PAL.gold;
    const lid = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.18, 0.86), itemMats.brass);
    lid.position.set(pos.x, pos.y + 0.79, pos.z);
    lid.castShadow = true;
    lid.name = 'fx:cache-lid';
    const band = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.05, 0.88), glowOf(accent));
    band.position.y = -0.02;
    band.name = 'fx:cache-band';
    lid.add(band);
    if (proj) {
      const mark = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.56), logoMat(proj.images.logo, 1.8));
      mark.rotation.x = -Math.PI / 2;
      mark.position.y = 0.095;
      mark.name = 'fx:cache-mark';
      lid.add(mark);
    }
    const glow = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.04, 0.6), glowOf(accent));
    glow.position.set(pos.x, pos.y + 0.87, pos.z);
    glow.name = 'fx:cache-glow';
    glow.visible = false;
    this.root.add(lid, glow);
    this.caches.push({ pos: pos.clone(), opened: false, lid, glow, building });
  }

  openCache(c: Cache, by: Combatant | null) {
    if (c.opened) return;
    c.opened = true;
    c.lid.userData.opening = 0.001;
    c.glow.visible = true;
    const rng = this.game.rng;
    const top = c.pos.clone();
    top.y += 0.9;
    // each project's cache always holds its signature weapon, gilded
    const proj = PROJECTS[c.building];
    const id: WeaponId = proj?.cache.weapon ?? this.rollWeapon(2);
    const items: LootItem[] = [
      { kind: 'weapon', weapon: makeWeapon(id, true) },
      { kind: 'ammo', type: WEAPONS[id].ammoType, amount: AMMO_INFO[WEAPONS[id].ammoType].pack * 2 },
      { kind: 'armor', amount: 100 },
      { kind: 'heal', count: 2 },
    ];
    const base = by ? Math.atan2(by.pos.x - c.pos.x, by.pos.z - c.pos.z) : rng.next() * 6.28;
    items.forEach((item, i) => {
      const a = base + (i - 1.5) * 0.55;
      const rest = new THREE.Vector3(c.pos.x + Math.sin(a) * 1.5, 0, c.pos.z + Math.cos(a) * 1.5);
      rest.y = this.game.physics.groundY(rest.x, rest.z, c.pos.y + 1.5) + 0.02;
      const d = this.spawn(item, rest, new THREE.Vector3(Math.sin(a) * 2.4, 3.6, Math.cos(a) * 2.4));
      if (d) d.group.position.copy(top);
    });
    this.game.fx.pickup(top, proj?.accent ?? PAL.gold);
    this.game.fx.flashLight(top, proj?.accent ?? PAL.gold, 80, 12, 0.5);
    this.game.events.emit('cache', { pos: c.pos.clone() });
  }

  nearestCache(pos: THREE.Vector3, maxDist: number): Cache | null {
    let best: Cache | null = null, bd = maxDist;
    for (const c of this.caches) {
      if (c.opened) continue;
      const d = Math.hypot(c.pos.x - pos.x, c.pos.z - pos.z);
      if (d < bd && Math.abs(c.pos.y - pos.y) < 2) { bd = d; best = c; }
    }
    return best;
  }

  // ---------------------------------------------------------------- pickup

  nearest(pos: THREE.Vector3, maxDist: number, filter?: (d: LootDrop) => boolean): LootDrop | null {
    let best: LootDrop | null = null, bd = maxDist;
    for (const d of this.drops) {
      if (d.taken || d.vel) continue;
      if (Math.abs(d.pos.y - pos.y) > 1.8) continue;
      const dist = Math.hypot(d.pos.x - pos.x, d.pos.z - pos.z);
      if (dist < bd && (!filter || filter(d))) { bd = dist; best = d; }
    }
    return best;
  }

  /** Would this combatant gain anything from the drop? */
  useful(d: LootDrop, c: Combatant): boolean {
    const it = d.item;
    if (it.kind === 'ammo') return c.ammo[it.type] < AMMO_INFO[it.type].max;
    if (it.kind === 'heal') return c.heals < c.maxHeals;
    if (it.kind === 'armor') return c.armor < c.maxArmor;
    return true;
  }

  /** Take a drop. `swap` allows replacing the held weapon when both slots are full. */
  take(d: LootDrop, c: Combatant, swap: boolean): boolean {
    if (d.taken) return false;
    const it = d.item;
    const g = this.game;
    if (it.kind === 'weapon') {
      const hasEmpty = c.weapons.some((w) => !w);
      if (!hasEmpty && !swap) return false;
      it.weapon.model.scale.setScalar(1);
      const dropped = c.giveWeapon(it.weapon);
      if (dropped) {
        const p = d.pos.clone();
        this.remove(d);
        this.spawn({ kind: 'weapon', weapon: dropped }, p);
      } else this.remove(d);
    } else if (it.kind === 'ammo') {
      const got = c.addAmmo(it.type, it.amount);
      if (got <= 0) return false;
      it.amount -= got;
      if (it.amount <= 0) this.remove(d);
    } else if (it.kind === 'heal') {
      if (c.heals >= c.maxHeals) return false;
      const got = Math.min(it.count, c.maxHeals - c.heals);
      c.heals += got;
      it.count -= got;
      if (it.count <= 0) this.remove(d);
    } else {
      if (c.armor >= c.maxArmor) return false;
      c.armor = Math.min(c.maxArmor, c.armor + it.amount);
      this.remove(d);
    }
    if (c.distToCam < 50) g.fx.pickup(new THREE.Vector3(d.pos.x, d.pos.y + 0.5, d.pos.z), d.color);
    g.events.emit('pickup', { who: c, label: d.label, kind: it.kind, color: d.color });
    return true;
  }

  /** Eliminated combatants drop what they carried. */
  dropAll(c: Combatant) {
    const g = this.game;
    const base = c.pos.clone();
    const items: LootItem[] = [];
    for (const w of c.weapons) if (w) { w.model.removeFromParent(); items.push({ kind: 'weapon', weapon: w }); }
    for (const t of Object.keys(c.ammo) as AmmoType[]) if (c.ammo[t] > 0) items.push({ kind: 'ammo', type: t, amount: c.ammo[t] });
    if (c.heals > 0) items.push({ kind: 'heal', count: c.heals });
    if (c.armor >= 25) items.push({ kind: 'armor', amount: c.armor >= 75 ? 100 : 50 });
    c.weapons = [null, null];
    items.forEach((item, i) => {
      const a = (i / Math.max(1, items.length)) * Math.PI * 2 + g.rng.next();
      const rest = new THREE.Vector3(base.x + Math.cos(a) * 1.1, 0, base.z + Math.sin(a) * 1.1);
      rest.y = g.physics.groundY(rest.x, rest.z, base.y + 1.6) + 0.02;
      if (rest.y < base.y - 6) rest.y = base.y;
      const d = this.spawn(item, rest, new THREE.Vector3(Math.cos(a) * 1.8, 3.2, Math.sin(a) * 1.8));
      if (d) d.group.position.set(base.x, base.y + 1.0, base.z);
    });
  }

  update(dt: number, camPos: THREE.Vector3) {
    this.time += dt;
    for (const d of this.drops) {
      const g = d.group;
      if (d.vel) {
        // pop-out arc towards the resting spot
        d.vel.y -= 14 * dt;
        g.position.addScaledVector(d.vel, dt);
        g.rotation.y += dt * 9;
        if (d.vel.y < 0 && g.position.y <= d.pos.y + 0.5) {
          d.vel = null;
          g.position.set(d.pos.x, d.pos.y + 0.5, d.pos.z);
        }
        continue;
      }
      const dx = d.pos.x - camPos.x, dz = d.pos.z - camPos.z;
      const far = dx * dx + dz * dz > 70 * 70;
      if (g.visible === far) g.visible = !far;
      if (far) continue;
      g.position.set(d.pos.x, d.pos.y + 0.5 + Math.sin(this.time * 2 + d.phase) * 0.06, d.pos.z);
      g.rotation.y = this.time * 0.9 + d.phase;
    }
    for (const c of this.caches) {
      const o = c.lid.userData.opening;
      if (o && o < 1) {
        const t = (c.lid.userData.opening = Math.min(1, o + dt * 2.2));
        c.lid.position.y = c.pos.y + 0.79 + t * 0.5;
        c.lid.scale.setScalar(1 - t);
        if (t >= 1) c.lid.visible = false;
      }
      (c.glow.material as THREE.MeshStandardMaterial).emissiveIntensity = 2.5 + Math.sin(this.time * 3) * 0.6;
    }
  }

  /** Hide all loot visuals (final-elimination replay). */
  setVisible(v: boolean) {
    this.root.visible = v;
    this.beams.visible = v;
    this.discs.visible = v;
  }

  reset() {
    for (const d of [...this.drops]) this.remove(d);
    for (const c of this.caches) { c.lid.removeFromParent(); c.glow.removeFromParent(); }
    this.caches.length = 0;
  }
}
