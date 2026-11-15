import * as THREE from 'three';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _ab = new THREE.Vector3(), _ac = new THREE.Vector3(), _at = new THREE.Vector3(), _bc = new THREE.Vector3(), _ba = new THREE.Vector3();
const _axis0 = new THREE.Vector3(), _axis1 = new THREE.Vector3(), _tmp = new THREE.Vector3();
const _aq = new THREE.Quaternion(), _bq = new THREE.Quaternion(), _inv = new THREE.Quaternion();
const _r0 = new THREE.Quaternion(), _r1 = new THREE.Quaternion(), _r2 = new THREE.Quaternion();
const _pq = new THREE.Quaternion(), _wq = new THREE.Quaternion();

const acosC = (v: number) => Math.acos(Math.min(1, Math.max(-1, v)));

/**
 * Analytic two-bone IK (shoulder/elbow/hand or hip/knee/foot).
 * Rotates `upper` and `lower` so that `end` reaches `target` (world space). `pole` is a world-space
 * direction the middle joint should bend towards. World matrices of the chain must be current on entry
 * and are refreshed on exit.
 */
export function solveTwoBone(upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3, weight = 1) {
  if (weight <= 0) return;
  _a.setFromMatrixPosition(upper.matrixWorld);
  _b.setFromMatrixPosition(lower.matrixWorld);
  _c.setFromMatrixPosition(end.matrixWorld);
  const lab = _a.distanceTo(_b), lcb = _b.distanceTo(_c);
  _at.subVectors(target, _a);
  const maxReach = (lab + lcb) * 0.999;
  let lat = _at.length();
  if (lat < 1e-4) return;
  lat = Math.min(Math.max(lat, Math.abs(lab - lcb) + 0.01), maxReach);
  _ab.subVectors(_b, _a).normalize();
  _ac.subVectors(_c, _a);
  const lac = _ac.length();
  _ac.multiplyScalar(1 / Math.max(lac, 1e-5));
  _ba.subVectors(_a, _b).normalize();
  _bc.subVectors(_c, _b).normalize();
  _at.normalize();

  const ac_ab_0 = acosC(_ac.dot(_ab));
  const ba_bc_0 = acosC(_ba.dot(_bc));
  const ac_at_0 = acosC(_ac.dot(_at));
  const ac_ab_1 = acosC((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat));
  const ba_bc_1 = acosC((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb));

  // Bend axis: perpendicular to the limb plane, chosen from the pole so the joint bends the right way.
  _axis0.crossVectors(_ac, pole);
  if (_axis0.lengthSq() < 1e-8) _axis0.crossVectors(_ac, _ab);
  if (_axis0.lengthSq() < 1e-8) _axis0.set(1, 0, 0);
  _axis0.normalize();
  _axis1.crossVectors(_ac, _at);
  if (_axis1.lengthSq() < 1e-10) _axis1.copy(_axis0);
  _axis1.normalize();

  upper.getWorldQuaternion(_aq);
  lower.getWorldQuaternion(_bq);

  // First put the middle joint into the pole plane: rotate the upper bone about the a->c axis.
  _tmp.copy(_ab).addScaledVector(_ac, -_ab.dot(_ac));
  if (_tmp.lengthSq() > 1e-8) {
    _tmp.normalize();
    const want = _c.crossVectors(_axis0, _ac).normalize(); // direction the elbow should sit in
    let ang = acosC(_tmp.dot(want));
    if (_b.crossVectors(_tmp, want).dot(_ac) < 0) ang = -ang;
    rotateWorld(upper, _r0.setFromAxisAngle(_ac, ang * weight));
    upper.updateMatrixWorld(true);
    upper.getWorldQuaternion(_aq);
    lower.getWorldQuaternion(_bq);
  }

  _inv.copy(_aq).invert();
  _r0.setFromAxisAngle(_tmp.copy(_axis0).applyQuaternion(_inv).normalize(), (ac_ab_1 - ac_ab_0) * weight);
  _r2.setFromAxisAngle(_tmp.copy(_axis1).applyQuaternion(_inv).normalize(), ac_at_0 * weight);
  _inv.copy(_bq).invert();
  _r1.setFromAxisAngle(_tmp.copy(_axis0).applyQuaternion(_inv).normalize(), (ba_bc_1 - ba_bc_0) * weight);

  upper.quaternion.multiply(_r0.premultiply(_r2));
  lower.quaternion.multiply(_r1);
  upper.updateMatrixWorld(true);
}

/**
 * Two-bone IK for a leg that already has a good pose (from a clip): bends the knee to the length that is needed and
 * swings the thigh so that `end` lands on `target`, changing nothing else - the knee keeps pointing where the clip
 * pointed it, so no pole direction is needed. World matrices of the chain must be current on entry and are
 * refreshed on exit. Returns how far short of the target the leg is when the target is out of reach (else 0).
 */
export function solveLegInPlace(upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3): number {
  _a.setFromMatrixPosition(upper.matrixWorld);
  _b.setFromMatrixPosition(lower.matrixWorld);
  _c.setFromMatrixPosition(end.matrixWorld);
  const lab = _a.distanceTo(_b), lbc = _b.distanceTo(_c);
  const dist = _a.distanceTo(target), reach = (lab + lbc) * 0.9995;
  const want = Math.min(Math.max(dist, Math.abs(lab - lbc) + 1e-3), reach);
  _ba.subVectors(_a, _b).normalize();
  _bc.subVectors(_c, _b).normalize();
  const cur = acosC(_ba.dot(_bc));
  const need = acosC((lab * lab + lbc * lbc - want * want) / (2 * lab * lbc));
  _axis0.crossVectors(_ba, _bc);
  if (_axis0.lengthSq() < 1e-8) {
    // dead straight: fold the shin back about the thigh's own sideways axis
    upper.getWorldQuaternion(_aq);
    _axis0.set(-1, 0, 0).applyQuaternion(_aq);
  }
  rotateWorld(lower, _r0.setFromAxisAngle(_axis0.normalize(), need - cur));
  lower.updateMatrixWorld(true);
  _c.setFromMatrixPosition(end.matrixWorld);
  _ac.subVectors(_c, _a).normalize();
  _at.subVectors(target, _a).normalize();
  rotateWorld(upper, _r1.setFromUnitVectors(_ac, _at));
  upper.updateMatrixWorld(true);
  return Math.max(0, dist - reach);
}

/** Apply a world-space rotation delta to a bone (pre-multiplies in world space). */
export function rotateWorld(bone: THREE.Object3D, worldDelta: THREE.Quaternion) {
  if (bone.parent) {
    bone.parent.getWorldQuaternion(_pq);
    _wq.copy(_pq).invert().multiply(worldDelta).multiply(_pq);
    bone.quaternion.premultiply(_wq);
  } else bone.quaternion.premultiply(worldDelta);
}

/** Set a bone's world rotation. */
export function setWorldQuaternion(bone: THREE.Object3D, world: THREE.Quaternion) {
  if (bone.parent) {
    bone.parent.getWorldQuaternion(_pq);
    bone.quaternion.copy(_pq.invert()).multiply(world);
  } else bone.quaternion.copy(world);
}
