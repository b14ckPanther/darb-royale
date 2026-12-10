import * as THREE from 'three';
import type { CharacterRig, PoseInput } from './character';
import { solveTwoBone, rotateWorld, setWorldQuaternion } from './ik';
import { damp, smoothstep } from '../core/math';
import { healModel } from '../game/itemModels';
import type { HealId } from '../game/items';

// Palm centres in hand-bone space (same points the weapon hold uses): fingers run along -Y, the left palm faces -X
// and the right palm +X.
const PALM_L = new THREE.Vector3(-0.03, -0.0937, 0.0207);
const PALM_R = new THREE.Vector3(0.03, -0.0937, 0.0207);

const _pc = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _n = new THREE.Vector3(), _f = new THREE.Vector3(), _x = new THREE.Vector3(), _z = new THREE.Vector3(), _pole = new THREE.Vector3();
const _qc = new THREE.Quaternion(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();

/**
 * Upper-body pose for using a healing item, laid over whatever the rig's clips and weapon hold produced this frame.
 * It runs right after `CharacterRig.update`: the rig puts every bone back to its clip pose at the start of the next
 * update, so nothing here accumulates.
 *
 *  - bandage: the left hand winds a roll of gauze round the right forearm (a band of cloth grows along the arm);
 *  - first aid kit: the left hand holds the open kit in front of the chest and dabs towards the right shoulder;
 *  - med kit: the left hand holds the case in front of the body and the right hand pumps its charge vial, slowly.
 *
 * With a weapon the right hand keeps hold of it and only the left hand works; unarmed, the right arm takes part.
 * In first person the hands are brought up in front of the camera so the action is visible.
 */
export class ItemUsePose {
  /** Blend weight of the pose, 0..1 (also read by tests). */
  amount = 0;
  /** Left palm to its target after the last update, metres (tests). */
  error = 0;
  /** How far the left palm travelled relative to the chest since the pose started (tests: the hand is working). */
  travel = 0;
  private kind: HealId = 'bandage';
  private t = 0;
  private progress = 0;
  private readonly prop = new THREE.Group();
  private readonly props: Record<HealId, THREE.Object3D>;
  private readonly wrap: THREE.Mesh;
  private readonly lastRel = new THREE.Vector3();
  private hasLast = false;

  constructor(private rig: CharacterRig) {
    const b = rig.bones;
    this.prop.name = 'itemProp';
    this.prop.position.copy(PALM_L);
    this.prop.visible = false;
    const mk = (id: HealId, scale: number, set: (o: THREE.Object3D) => void) => {
      const o = healModel(id);
      o.scale.setScalar(scale);
      set(o);
      o.visible = false;
      this.prop.add(o);
      return o;
    };
    // seated in the left palm: the palm faces -X, so the model's base (its -Y) is turned towards +X
    this.props = {
      bandage: mk('bandage', 0.8, (o) => { o.rotation.set(0, 0, Math.PI / 2); o.position.set(-0.012, 0, 0); }),
      aid: mk('aid', 0.7, (o) => { o.rotation.set(Math.PI / 2, 0, Math.PI / 2); o.position.set(-0.012, 0.01, 0); }),
      med: mk('med', 0.72, (o) => { o.rotation.set(Math.PI / 2, 0, Math.PI / 2); o.position.set(-0.012, 0.01, 0); }),
    };
    b.HandL.add(this.prop);
    // the gauze already wound on: a sleeve round the right forearm that grows towards the wrist
    const len = b.HandR.position.length();
    const geo = new THREE.CylinderGeometry(0.063, 0.056, 1, 16, 1, true);
    geo.translate(0, 0.5, 0);
    this.wrap = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xd9d2bb, roughness: 0.95, side: THREE.DoubleSide }));
    this.wrap.name = 'itemWrap';
    this.wrap.quaternion.setFromUnitVectors(_a.set(0, 1, 0), _b.copy(b.HandR.position).normalize());
    this.wrap.position.copy(b.HandR.position).multiplyScalar(0.3);
    this.wrap.userData.len = len * 0.45;
    this.wrap.visible = false;
    this.wrap.castShadow = true;
    b.ForeArmR.add(this.wrap);
  }

  /**
   * @param item the item being used, or null
   * @param elapsed seconds since the use started
   * @param progress 0..1
   */
  update(p: PoseInput, item: HealId | null, elapsed: number, progress: number) {
    const rig = this.rig, b = rig.bones;
    const dt = p.dt;
    if (item) {
      if (this.amount === 0 || item !== this.kind) { this.travel = 0; this.hasLast = false; }
      this.kind = item; this.t = elapsed; this.progress = progress;
    } else this.t += dt;
    const blocked = rig.lodFar || p.seated || p.dropping || p.swimming || !rig.root.visible;
    this.amount = blocked ? 0 : damp(this.amount, item ? 1 : 0, item ? 9 : 13, dt);
    if (!item && this.amount < 0.01) this.amount = 0;
    if (this.amount <= 0) {
      this.prop.visible = false;
      this.wrap.visible = false;
      this.hasLast = false;
      return;
    }
    const w = smoothstep(0, 1, this.amount);
    const kind = this.kind, t = this.t;
    const armed = p.armed && !!rig.hold;
    const fp = p.firstPerson && !!p.camPos && !!p.camQuat;

    // ---- body: hunch over the work and look down at it (third person only: in first person the camera is the head)
    if (!fp) {
      rig.root.updateMatrixWorld(true);
      const right = _x.set(-1, 0, 0).applyQuaternion(rig.root.quaternion); // the character's right (model faces +Z, +X is its left)
      const breathe = kind === 'med' ? Math.sin(t * 2.6) * 0.03 : 0;
      rotateWorld(b.Spine1, _q.setFromAxisAngle(right, -(0.1 + breathe) * w));
      rotateWorld(b.Neck, _q.setFromAxisAngle(right, -0.26 * w));
      rotateWorld(b.Head, _q.setFromAxisAngle(right, -0.16 * w));
      b.Spine1.updateMatrixWorld(true);
    }

    // ---- reference frame: the chest (third person) or the camera (first person). x = character's left.
    const chest = b.Chest;
    if (fp) {
      _pc.copy(p.camPos!);
      _qc.copy(p.camQuat!).multiply(_q.setFromAxisAngle(_a.set(0, 1, 0), Math.PI)); // camera looks down -Z; turn so +Z is forward
    } else {
      _pc.setFromMatrixPosition(chest.matrixWorld);
      chest.matrixWorld.decompose(_a, _qc, _s);
    }
    const at = (out: THREE.Vector3, x: number, y: number, z: number) => out.set(x, y, z).applyQuaternion(_qc).add(_pc);
    const dir = (out: THREE.Vector3, x: number, y: number, z: number) => out.set(x, y, z).applyQuaternion(_qc).normalize();

    // ---- right arm (unarmed only): bring the forearm in front of the body so there is something to work on
    const pump = 0.5 + 0.5 * Math.sin(t * 2.6); // the med kit's slow pumping, 0..1
    if (!armed) {
      const k = kind === 'bandage' ? 0 : 0.5 - 0.5 * Math.cos((t / 1.1) * Math.PI * 2);
      const target = _a;
      if (fp) {
        // first person: the same actions, held up where the camera can see them
        if (kind === 'bandage') at(target, 0.05, -0.18, 0.4);
        else if (kind === 'aid') at(target, -0.05 + 0.11 * k, -0.19 + 0.02 * k, 0.4 - 0.02 * k);
        else at(target, 0.08, -0.155 + pump * 0.06, 0.43);
      } else if (kind === 'bandage') at(target, -0.03, -0.15, 0.3); // forearm held level across the body
      else if (kind === 'aid') at(target, -0.03 + 0.1 * k, -0.14 + 0.14 * k, 0.25 - 0.09 * k); // kit -> left shoulder and back
      else at(target, 0.05, -0.085 + pump * 0.075, 0.27); // pressing down on the vial on top of the case
      // palm faces the body / up (down onto the case for the med kit), fingers towards the character's left
      if (kind === 'med') dir(_n, 0.05, -0.95, -0.3);
      else dir(_n, 0.15, kind === 'bandage' ? 0.75 : 0.2, kind === 'bandage' ? -0.6 : -0.95);
      dir(_f, 1, 0.15, 0.1);
      // elbow out to the side (well out in first person, so the forearm lies across the view and not along it)
      if (fp) dir(_pole, -1, -0.3, 0.15);
      else dir(_pole, -0.75, -0.6, -0.25);
      this.hand(b.ArmR, b.ForeArmR, b.HandR, PALM_R, target, _n, _f, 1, _pole, w);
    }

    // ---- left hand: the working hand
    const target = _b;
    if (kind === 'bandage') {
      // wind round the right forearm: a circle about the forearm's own axis, moving along it as the roll pays out
      b.ForeArmR.updateWorldMatrix(true, false);
      b.HandR.updateWorldMatrix(true, false);
      const elbow = _c.setFromMatrixPosition(b.ForeArmR.matrixWorld), wrist = _d.setFromMatrixPosition(b.HandR.matrixWorld);
      const axis = _z.subVectors(wrist, elbow);
      const len = axis.length() || 1;
      axis.multiplyScalar(1 / len);
      const along = 0.32 + 0.38 * this.progress;
      const u = _x.set(0, 1, 0).addScaledVector(axis, -axis.y).normalize(); // up, made perpendicular to the forearm
      const v = _f.crossVectors(axis, u);
      const ang = t * Math.PI * 2 * 1.5;
      const r = 0.1;
      target.copy(elbow).addScaledVector(axis, len * along).addScaledVector(u, Math.cos(ang) * r).addScaledVector(v, Math.sin(ang) * r);
      // palm towards the forearm, fingers along the direction of travel round it
      _n.copy(elbow).addScaledVector(axis, len * along).sub(target).normalize();
      _f.copy(v).multiplyScalar(Math.cos(ang)).addScaledVector(u, -Math.sin(ang)).normalize();
      // the far side of the circle is behind the arm: do not ask the wrist to turn all the way round with it
      dir(_a, -0.9, 0.25, 0.2);
      _f.lerp(_a, 0.6).normalize();
      dir(_a, -0.1, 0.25, -0.95);
      _n.lerp(_a, 0.55).normalize();
    } else if (kind === 'aid') {
      // hold the kit in front of the chest; with a weapon in the other hand the kit itself goes to the shoulder
      const k = armed ? 0.5 - 0.5 * Math.cos((t / 1.1) * Math.PI * 2) : 0;
      if (fp) at(target, 0.1 - 0.03 * k, -0.22 + 0.04 * k + Math.sin(t * 5.5) * 0.004, 0.41);
      else at(target, 0.07 - 0.13 * k, -0.17 + 0.17 * k + Math.sin(t * 5.5) * 0.004, 0.27 - 0.1 * k);
      if (fp) { dir(_n, 0, 0.92, -0.38); dir(_f, -0.25, 0.1, 1); } // standing on the palm, its lit face towards the eye
      else { dir(_n, -0.2, 0.55 - 0.45 * k, -0.8); dir(_f, -1, 0.1, 0.15); }
    } else {
      // hold the case level in front of the body; it gives a little under each pump (with a weapon in the other
      // hand there is nothing to pump with, so the case itself is worked up and down)
      const give = (armed ? 0.05 : -0.012) * pump;
      if (fp) at(target, 0.1, -0.26 + give, 0.43);
      else at(target, 0.07, -0.21 + give, 0.27);
      if (fp) { dir(_n, 0, 0.92, -0.38); dir(_f, -0.25, 0.1, 1); }
      else { dir(_n, -0.2, 0.55, -0.8); dir(_f, -1, 0.1, 0.15); }
    }
    dir(_pole, 0.75, -0.6, -0.25);
    this.error = this.hand(b.ArmL, b.ForeArmL, b.HandL, PALM_L, target, _n, _f, -1, _pole, w);

    // ---- props
    this.prop.visible = this.amount > 0.35;
    for (const id of Object.keys(this.props) as HealId[]) this.props[id].visible = id === kind;
    const wrapOn = kind === 'bandage' && !!item && this.progress > 0.04;
    this.wrap.visible = wrapOn;
    if (wrapOn) this.wrap.scale.set(1, Math.max(0.01, this.wrap.userData.len * this.progress), 1);

    // ---- diagnostics: movement of the working hand relative to the chest
    chest.updateWorldMatrix(true, false);
    const rel = chest.worldToLocal(_a.copy(PALM_L).applyMatrix4(b.HandL.matrixWorld));
    if (this.hasLast) this.travel += rel.distanceTo(this.lastRel);
    this.lastRel.copy(rel);
    this.hasLast = true;
  }

  /**
   * Two-bone IK that puts a palm on `target` with the palm facing `normal` and the fingers along `fingers`.
   * `side` is -1 for the left hand, +1 for the right. Returns how far the palm ended up from the target.
   */
  private hand(arm: THREE.Bone, fore: THREE.Bone, hand: THREE.Bone, palm: THREE.Vector3, target: THREE.Vector3, normal: THREE.Vector3, fingers: THREE.Vector3,
    side: number, pole: THREE.Vector3, weight: number): number {
    // hand-bone axes in world space: X = palm normal * side, Y = -fingers, Z = X x Y
    const x = _x.copy(normal).multiplyScalar(side);
    const y = _s.copy(fingers).multiplyScalar(-1);
    y.addScaledVector(x, -y.dot(x)).normalize();
    const z = _z.crossVectors(x, y);
    _q2.setFromRotationMatrix(_m.makeBasis(x, y, z));
    const wrist = _c.copy(target).sub(_d.copy(palm).applyQuaternion(_q2));
    arm.updateWorldMatrix(true, false);
    fore.updateWorldMatrix(false, false);
    hand.updateWorldMatrix(false, false);
    // roll the shoulder forward a little when the target is just out of reach (the rig has no clavicles)
    const shoulder = _d.setFromMatrixPosition(arm.matrixWorld);
    const reach = (fore.position.length() + hand.position.length()) * 0.985;
    const dist = shoulder.distanceTo(wrist);
    if (dist > reach) {
      const slide = Math.min(dist - reach, 0.12) * weight;
      const move = _n.subVectors(wrist, shoulder).multiplyScalar(slide / dist);
      arm.parent!.getWorldQuaternion(_q).invert();
      arm.position.add(move.applyQuaternion(_q));
      arm.updateMatrixWorld(true);
    }
    solveTwoBone(arm, fore, hand, wrist, pole, weight);
    hand.getWorldQuaternion(_q);
    setWorldQuaternion(hand, _q.slerp(_q2, weight));
    hand.updateMatrixWorld(true);
    return _d.copy(palm).applyMatrix4(hand.matrixWorld).distanceTo(target);
  }

  /** Put the props away at once (replay start, respawn): no blend out. */
  hide() {
    this.amount = 0;
    this.prop.visible = false;
    this.wrap.visible = false;
    this.hasLast = false;
  }

  dispose() {
    this.prop.removeFromParent();
    this.wrap.removeFromParent();
    (this.wrap.material as THREE.Material).dispose();
    this.wrap.geometry.dispose();
  }
}
