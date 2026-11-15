// The built car model files, checked without the game: size, orientation, triangle budgets, named parts, wheel pivots,
// light materials, collider hulls, and that the source model is still the file that was supplied.
//   node tests/car-model-test.mjs
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

const SOURCE = 'car-source/skoda-octavia-rs-2014.original.glb';
const SOURCE_SHA256 = 'c90955ef0ac062a929405810b341429f5b96fb425e3eb47e3983c5ea2a62e066';
const bad = [];
const check = (ok, what, detail = '') => { if (!ok) bad.push(`${what}${detail ? ` (${detail})` : ''}`); };
const f = (x) => +x.toFixed(3);

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const load = async (lod) => {
  const doc = await io.read(`public/models/octavia-lod${lod}.glb`);
  const nodes = new Map();
  for (const n of doc.getRoot().listNodes()) nodes.set(n.getName(), n);
  const tris = (n) => { let t = 0; n.traverse((c) => { for (const p of c.getMesh()?.listPrimitives() ?? []) t += p.getIndices().getCount() / 3; }); return t; };
  const mats = (n) => { const s = new Set(); n.traverse((c) => { for (const p of c.getMesh()?.listPrimitives() ?? []) s.add(p.getMaterial()?.getName()); }); return s; };
  return { doc, nodes, tris, mats, root: nodes.get('octavia') };
};
const [L0, L1, L2] = await Promise.all([0, 1, 2].map(load));

// ---- the source is untouched
if (existsSync(SOURCE)) check(createHash('sha256').update(readFileSync(SOURCE)).digest('hex') === SOURCE_SHA256, 'car-source original has been modified');

// ---- budgets
const t0 = L0.tris(L0.root), t1 = L1.tris(L1.root), t2 = L2.tris(L2.root) - L2.tris(L2.nodes.get('collider_lower')) - L2.tris(L2.nodes.get('collider_upper'));
check(t0 >= 80000 && t0 <= 100000, 'close-up model is not 80-100k triangles', t0);
check(t1 < t0 / 3 && t1 > 8000, 'middle level is not clearly lighter than the close-up one', t1);
check(t2 < t1 / 3 && t2 > 1500, 'far level is not clearly lighter than the middle one', t2);

// ---- size, way up, way round (glTF: +Y up, the game wants the nose at -Z and the left side at -X)
const bounds = (L, name) => { const n = L.nodes.get(name); return n ? getBounds(n) : null; };
const bf = bounds(L0, 'bumper_front'), br = bounds(L0, 'bumper_rear');
const length = br.max[2] - bf.min[2];
check(Math.abs(length - 4.69) < 0.01, 'bumper to bumper is not 4.69 m', f(length));
const all = getBounds(L0.root);
check(Math.abs(all.min[1]) < 0.003, 'tyres are not on the ground', f(all.min[1]));
const roofTop = getBounds(L0.nodes.get('roof')).max[1];
check(roofTop > 1.36 && roofTop < 1.47, 'roof height is not that of a lowered Octavia (1.45 m standard)', f(roofTop));
const cz = (b) => (b.min[2] + b.max[2]) / 2, cx = (b) => (b.min[0] + b.max[0]) / 2, cy = (b) => (b.min[1] + b.max[1]) / 2;
check(cz(bounds(L0, 'hood')) < -1 && cz(bounds(L0, 'plate_front')) < -2 && cz(bounds(L0, 'plate_rear')) > 2, 'nose does not point to -Z');
check(cx(bounds(L0, 'headlight_l')) < -0.4 && cx(bounds(L0, 'headlight_r')) > 0.4 && cx(bounds(L0, 'steering_wheel')) < -0.2, 'left is not -X (the car is left-hand drive)');
check(cy(bounds(L0, 'roof')) > cy(bounds(L0, 'hood')) + 0.3, 'roof is not above the hood');

// ---- named parts
const PARTS = ['hood', 'roof', 'sunroof_glass', 'door_fl', 'door_fr', 'door_rl', 'door_rr', 'mirror_l', 'mirror_r', 'grille', 'grille_lower', 'splitter',
  'headlight_l', 'headlight_r', 'foglight_l', 'foglight_r', 'taillight_l', 'taillight_r', 'plate_front', 'plate_rear', 'cabin', 'steering_wheel',
  'bumper_front', 'bumper_rear', 'shell', 'boot', 'windows', 'trim', 'underbody', 'badge_front', 'badge_rear'];
for (const p of PARTS) check(L0.nodes.has(p) && L0.tris(L0.nodes.get(p)) > 0, `part missing: ${p}`);
const only = (name, ...allowed) => { const m = [...L0.mats(L0.nodes.get(name))]; check(m.every((x) => allowed.includes(x)), `${name} has other materials than ${allowed.join(', ')}`, m.join(',')); };
only('hood', 'carbon');
only('roof', 'carbon');
only('sunroof_glass', 'sunroof_glass');
only('splitter', 'splitter_black');
for (const d of ['door_fl', 'door_fr', 'door_rl', 'door_rr', 'shell', 'boot', 'bumper_front']) check(L0.mats(L0.nodes.get(d)).has('paint') && !L0.mats(L0.nodes.get(d)).has('carbon'), `${d} is not painted`);
for (const n of ['hood', 'roof', 'plate_front', 'plate_rear']) {
  let uv = true;
  L0.nodes.get(n).traverse((c) => { for (const p of c.getMesh()?.listPrimitives() ?? []) if (['carbon', 'plate'].includes(p.getMaterial().getName()) && !p.getAttribute('TEXCOORD_0')) uv = false; });
  check(uv, `${n} has no texture coordinates`);
}
// the sunroof sits in the front half of the roof and is narrower than it
const roof = bounds(L0, 'roof'), sun = bounds(L0, 'sunroof_glass');
check(sun.min[0] > roof.min[0] + 0.1 && sun.max[0] < roof.max[0] - 0.1 && cz(sun) < cz(roof), 'sunroof is not a panel inside the front half of the roof');

// ---- lights, at every level
for (const [i, L] of [L0, L1, L2].entries()) {
  const m = L.mats(L.root);
  for (const lamp of ['lamp_drl', 'lamp_amber', 'lamp_head', 'lamp_tail', 'lamp_brake', 'lamp_reverse']) check(m.has(lamp), `LOD${i} has no ${lamp}`);
}
check(['lamp_drl', 'lamp_amber', 'lamp_head'].every((m) => L0.mats(L0.nodes.get('headlight_l')).has(m)), 'headlight parts are not separated (strip / amber corner / projector)');
check(['lamp_tail', 'lamp_brake', 'lamp_reverse'].every((m) => L0.mats(L0.nodes.get('taillight_r')).has(m)), 'tail light parts are not separated (tail / brake / reverse)');

// ---- wheels: a pivot at each hub centre, a spinning part and a brake part under it
const R = L0.root.getExtras().wheelRadius;
const hubs = [];
for (const [i, L] of [L0, L1, L2].entries()) {
  for (const w of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) {
    const piv = L.nodes.get(w);
    if (!piv) { check(false, `LOD${i}: no ${w}`); continue; }
    const p = piv.getWorldTranslation();
    const spin = L.nodes.get(`${w}_spin`);
    check(spin && spin.getParentNode() === piv, `LOD${i} ${w}: no spinning part under the pivot`);
    const b = getBounds(spin);
    // a turned part is centred on its axle: the pivot has to be at the centre of the tyre in height and length
    check(Math.abs(cy(b) - p[1]) < 0.003 && Math.abs(cz(b) - p[2]) < 0.003, `LOD${i} ${w}: pivot is not at the hub centre`, `${f(cy(b) - p[1])}, ${f(cz(b) - p[2])}`);
    check(Math.abs((b.max[1] - b.min[1]) / 2 - R) < 0.004 && Math.abs(p[1] - R) < 0.004, `LOD${i} ${w}: radius / height off`, f((b.max[1] - b.min[1]) / 2));
    check((w[6] === 'f') === (p[2] < 0) && (w[7] === 'l') === (p[0] < 0), `LOD${i} ${w}: on the wrong corner`);
    if (i === 0) {
      hubs.push(p);
      check(['rubber', 'rim', 'disc'].every((m) => L.mats(spin).has(m)), `${w}: tyre / rim / disc missing from the spinning part`, [...L.mats(spin)].join(','));
      const brake = L.nodes.get(`${w}_brake`);
      check(brake && brake.getParentNode() === piv && L.mats(brake).has('caliper') && !L.mats(spin).has('caliper'), `${w}: caliper is not a separate non-spinning part`);
    }
  }
}
const wheelbase = hubs[2][2] - hubs[0][2], track = hubs[1][0] - hubs[0][0];
check(Math.abs(wheelbase - 2.69) < 0.03, 'wheelbase is not that of the real car (2.686 m)', f(wheelbase));
check(track > 1.45 && track < 1.6, 'track width implausible', f(track));

// ---- collider hulls
for (const c of ['collider_lower', 'collider_upper']) {
  const n = L2.nodes.get(c);
  check(!!n && L2.tris(n) >= 20 && L2.tris(n) <= 300, `${c} missing or too heavy`);
}
const lo = bounds(L2, 'collider_lower'), up = bounds(L2, 'collider_upper');
check(lo && up && up.max[1] > lo.max[1] + 0.3 && up.max[2] - up.min[2] < (lo.max[2] - lo.min[2]) * 0.8, 'upper hull is not the cabin on top of the body');
check(lo && lo.max[0] - lo.min[0] < 1.85, 'lower hull includes the mirrors', lo && f(lo.max[0] - lo.min[0]));

console.log(JSON.stringify({ triangles: [t0, t1, t2], length: f(length), roofHeight: f(roofTop), wheelbase: f(wheelbase), track: f(track), wheelRadius: f(R), parts: PARTS.length }));
console.log(bad.length ? `car model test: FAIL — ${bad.join('; ')}` : 'car model test: PASS');
process.exit(bad.length ? 1 : 0);
