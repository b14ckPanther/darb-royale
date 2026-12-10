import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Builder } from '../buildings';
import { ceilingLight, wallLamp, shelf, crateStack } from '../furnish';

/**
 * Project 2 — "Domed rotunda".
 * A 16-sided stone drum under a ribbed verdigris dome with a glowing lantern, entered through four porticos.
 * Inside: a dais under the oculus, radial grand stairs to a gallery ring at +4.2 m, alcoves under the gallery.
 * Polar helpers: angle `a` is measured from +X towards +Z; bay `i` is centred on `i * STEP`.
 */
type K = Parameters<Builder>[0];

const N = 16, STEP = (Math.PI * 2) / N, HALF = STEP / 2;
const F0 = 0.16; // hall floor
const F1 = 4.2; // gallery
const WT = 7.4; // top of the drum
const R = 14.5; // wall centreline, vertex radius
const AP = R * Math.cos(HALF); // wall centreline apothem (14.22)
const AP_IN = AP - 0.25, AP_OUT = AP + 0.25;
const GAL_IN = 9.4; // gallery inner edge, vertex radius

const pol = (r: number, a: number): [number, number] => [r * Math.cos(a), r * Math.sin(a)];
/** Bay frame: u along the tangent (towards increasing angle), d outwards. */
const P = (a: number, u: number, d: number): [number, number] => [Math.cos(a) * d - Math.sin(a) * u, Math.sin(a) * d + Math.cos(a) * u];
/** Yaw that turns a part's local X onto the tangent of bay `a` (its local +Z then faces the centre). */
const RYT = (a: number) => Math.atan2(-Math.cos(a), -Math.sin(a));

function seg(k: K, mat: string, x1: number, z1: number, x2: number, z2: number, y0: number, y1: number, t: number, shadow?: boolean) {
  const dx = x2 - x1, dz = z2 - z1;
  k.box(mat, Math.hypot(dx, dz), y1 - y0, t, (x1 + x2) / 2, (y0 + y1) / 2, (z1 + z2) / 2, { ry: Math.atan2(-dz, dx), shadow });
}

/** Vertical prism over a plan polygon (convex polygons get a convex-hull collider). */
function prism(pts: [number, number][], y0: number, y1: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  pts.forEach(([x, z], i) => (i ? s.lineTo(x, z) : s.moveTo(x, z)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false });
  g.rotateX(Math.PI / 2);
  g.translate(0, y1, 0);
  return g;
}

/** Box geometry placed with a yaw (for merging many small trims into one part). */
function yawBox(sx: number, sy: number, sz: number, x: number, y: number, z: number, ry: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  g.applyMatrix4(new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z));
  return g;
}
/** Box geometry with explicit X (length) and Y (thickness) axes. */
function axisBox(sx: number, sy: number, sz: number, pos: THREE.Vector3, xAxis: THREE.Vector3, yAxis: THREE.Vector3): THREE.BufferGeometry {
  const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();
  const g = new THREE.BoxGeometry(sx, sy, sz);
  g.applyMatrix4(new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis).setPosition(pos));
  return g;
}
const merged = (list: THREE.BufferGeometry[]) => mergeGeometries(list, false)!;

export const build: Builder = (k) => {
  const STONE = 'plaster_cream';
  const glow = (mat: string, sx: number, sy: number, sz: number, x: number, y: number, z: number, ry = 0, rz = 0) => k.box(mat, sx, sy, sz, x, y, z, { ry, rz, solid: false });
  /** Box in a bay frame. */
  const B = (a: number, mat: string, sx: number, sy: number, sz: number, u: number, y: number, d: number, solid = true) => {
    const [x, z] = P(a, u, d);
    k.box(mat, sx, sy, sz, x, y, z, solid ? { ry: RYT(a) } : { ry: RYT(a), solid: false });
  };

  // ------------------------------------------------------------------ floor + dais
  k.cyl('marble', 14.8, F0, 0, F0 / 2, 0, { seg: N, ry: HALF, hint: 'hull' });
  k.cyl('marble_green', 2.6, 0.26, 0, F0 + 0.13, 0, { seg: N });
  k.cyl('glow_gold', 2.62, 0.03, 0, F0 + 0.2, 0, { seg: N, solid: false });
  k.cache(0, F0 + 0.26, 0, 0);
  // inlaid light lines from the dais to the four doors
  for (let q = 0; q < 4; q++) {
    const a = q * Math.PI / 2;
    const [x, z] = P(a, 0, 8.2);
    glow('glow_gold_soft', 0.14, 0.012, 10.6, x, F0 + 0.007, z, RYT(a));
  }

  // ------------------------------------------------------------------ drum: lower tier (doors / windows / alcove walls), clerestory, pilasters
  const L = 2 * R * Math.sin(HALF);
  const coveGeo: THREE.BufferGeometry[] = [], corniceGeo: THREE.BufferGeometry[] = [], shelfGeo: THREE.BufferGeometry[] = [], shelfGlow: THREE.BufferGeometry[] = [];
  for (let i = 0; i < N; i++) {
    const a = i * STEP;
    const [x1, z1] = pol(R, a - HALF), [x2, z2] = pol(R, a + HALF);
    const door = i % 4 === 0, win = i % 2 === 1;
    k.wall(STONE, x1, z1, x2, z2, F0, 4.0 - F0, {
      t: 0.5,
      openings: door ? [{ at: L / 2, w: 3.2, h: 3.3, frame: false }] : win ? [{ at: L / 2, w: 1.5, sill: 0.8, h: 2.5, glass: true, frame: false }] : [],
    });
    if (door) {
      for (const u of [-1.72, 1.72]) B(a, 'brass', 0.24, 3.42, 0.62, u, F0 + 1.71, AP);
      B(a, 'brass', 3.68, 0.24, 0.62, 0, F0 + 3.42, AP);
      B(a, 'glow_gold', 3.2, 0.1, 0.02, 0, F0 + 3.42, AP + 0.321, false);
      B(a, 'glow_gold', 3.2, 0.1, 0.02, 0, F0 + 3.42, AP - 0.321, false);
    } else if (win) {
      B(a, 'glow_gold_soft', 1.5, 0.08, 0.02, 0, F0 + 3.42, AP_OUT + 0.011, false);
    }
    // clerestory: sill band, glass, head band
    seg(k, STONE, x1, z1, x2, z2, 4.0, 5.0, 0.5);
    seg(k, 'glass', x1, z1, x2, z2, 5.0, 6.6, 0.08, false);
    seg(k, STONE, x1, z1, x2, z2, 6.6, WT, 0.5);
    // pilaster on the corner
    k.cyl('marble', 0.5, WT - F0, x1, (WT + F0) / 2, z1, { seg: 10 });
    const [cx, cz] = P(a, 0, AP_IN - 0.011), [ox, oz] = P(a, 0, AP_OUT + 0.011);
    coveGeo.push(yawBox(4.4, 0.14, 0.02, cx, 6.95, cz, RYT(a)));
    // light shelf over the clerestory: its glowing underside is what you see through the glass from the street
    const [hx, hz] = P(a, 0, AP_IN - 0.5), [h2x, h2z] = P(a, 0, AP_IN - 0.52);
    shelfGeo.push(yawBox(5.5, 0.14, 1.0, hx, 6.68, hz, RYT(a)));
    shelfGlow.push(yawBox(5.0, 0.02, 0.8, h2x, 6.6, h2z, RYT(a)));
    corniceGeo.push(yawBox(4.7, 0.1, 0.02, ox, 7.15, oz, RYT(a)));
  }
  k.mesh('glow_warm', merged(coveGeo));
  k.mesh('brass', merged(shelfGeo));
  k.mesh('glow_warm', merged(shelfGlow));
  k.mesh('glow_gold', merged(corniceGeo));

  // ------------------------------------------------------------------ dome: closed faceted shell, ribs, lantern
  const DO: [number, number][] = [], DI: [number, number][] = [];
  const TO = Math.acos(2.5 / 14.7), TI = Math.acos(2.5 / 14.3), DS = 7;
  for (let j = 0; j <= DS; j++) {
    DO.push([14.7 * Math.cos((TO * j) / DS), 7.75 + 5.4 * Math.sin((TO * j) / DS)]);
    DI.push([14.3 * Math.cos((TI * j) / DS), WT + 5.35 * Math.sin((TI * j) / DS)]);
  }
  const profile = [[14.3, WT], [15.1, WT], [15.1, 7.75], ...DO, ...[...DI].reverse()].map(([r, y]) => new THREE.Vector2(r, y));
  const domeGeo = new THREE.LatheGeometry(profile, N, HALF, Math.PI * 2).toNonIndexed();
  domeGeo.computeVertexNormals();
  k.mesh('metal_green', domeGeo);
  const ribs = (line: [number, number][], side: 1 | -1, w: number, h: number, off: number, every = 1) => {
    const list: THREE.BufferGeometry[] = [];
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < N; i += every) {
      const a = HALF + i * STEP, c = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      for (let j = 0; j < DS; j++) {
        const [r0, y0] = line[j], [r1, y1] = line[j + 1];
        const len = Math.hypot(r1 - r0, y1 - y0);
        const m = c.clone().multiplyScalar((r1 - r0) / len).addScaledVector(up, (y1 - y0) / len);
        const n = c.clone().multiplyScalar(((y1 - y0) / len) * side).addScaledVector(up, (-(r1 - r0) / len) * side);
        const pos = c.clone().multiplyScalar((r0 + r1) / 2).addScaledVector(up, (y0 + y1) / 2).addScaledVector(n, off);
        list.push(axisBox(len + 0.06, h, w, pos, m, n));
      }
    }
    return merged(list);
  };
  k.mesh('brass', ribs(DO, 1, 0.34, 0.26, 0.08));
  k.mesh('glow_gold', ribs(DO, 1, 0.08, 0.03, 0.225));
  k.mesh('brass', ribs(DI, -1, 0.3, 0.2, 0.06));
  k.mesh('glow_gold_soft', ribs(DI, -1, 0.1, 0.03, 0.175));
  // lantern over the oculus
  const LY = DO[DS][1]; // 13.07
  k.cyl('glass_gold', 2.5, 0.08, 0, LY - 0.2, 0, { seg: N, ry: HALF, shadow: false });
  k.cyl('brass', 2.75, 0.22, 0, LY + 0.05, 0, { seg: N, ry: HALF });
  k.cyl('glow_gold', 2.0, 1.3, 0, LY + 0.8, 0, { seg: N, ry: HALF });
  const posts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) { const [x, z] = pol(2.1, HALF + i * STEP * 2); posts.push(yawBox(0.22, 1.3, 0.22, x, LY + 0.8, z, -(HALF + i * STEP * 2))); }
  k.mesh('brass', merged(posts));
  k.cyl('brass', 2.7, 0.18, 0, LY + 1.54, 0, { seg: N, ry: HALF });
  k.cyl('metal_green', 2.5, 1.0, 0, LY + 2.13, 0, { seg: N, ry: HALF, rTop: 0.18 });
  k.cyl('brass', 0.08, 0.8, 0, LY + 3.0, 0, { seg: 6 });
  k.light(0, 10.6, 0, 'interior', 0xffc46a, 2.0, 26);
  // corona chandelier under the oculus
  k.mesh('brass', new THREE.TorusGeometry(3.4, 0.09, 6, 32), 0, 9.6, 0, { rx: Math.PI / 2 });
  k.mesh('glow_gold', new THREE.TorusGeometry(3.4, 0.05, 6, 32), 0, 9.5, 0, { rx: Math.PI / 2 });
  for (let q = 0; q < 4; q++) { const [x, z] = pol(3.4, Math.PI / 4 + q * Math.PI / 2); k.cyl('metal_trim', 0.025, 3.0, x, 11.1, z, { seg: 6 }); }

  // ------------------------------------------------------------------ gallery ring, rails, columns
  const RI = AP_IN / Math.cos(HALF);
  const caps: THREE.BufferGeometry[] = [];
  for (let i = 0; i < N; i++) {
    const a = i * STEP;
    k.mesh('marble', prism([pol(GAL_IN, a - HALF), pol(GAL_IN, a + HALF), pol(RI, a + HALF), pol(RI, a - HALF)], F1 - 0.3, F1), 0, 0, 0, { hint: 'hull' });
    const stairBay = i === 2 || i === 10;
    const [rx1, rz1] = pol(GAL_IN + 0.06, a - HALF), [rx2, rz2] = pol(GAL_IN + 0.06, a + HALF);
    if (!stairBay) {
      seg(k, 'glass', rx1, rz1, rx2, rz2, F1, F1 + 1.0, 0.06, false);
      seg(k, 'brass', rx1, rz1, rx2, rz2, F1 + 1.0, F1 + 1.06, 0.1);
      const [gx, gz] = P(a, 0, GAL_IN * Math.cos(HALF) - 0.011);
      glow('glow_gold_soft', 3.5, 0.1, 0.02, gx, F1 - 0.15, gz, RYT(a));
    }
    if (i % 2 === 1) {
      const [x, z] = pol(9.75, a);
      k.cyl('marble', 0.4, F1 - 0.3 - F0, x, (F1 - 0.3 + F0) / 2, z, { seg: 12 });
      caps.push(yawBox(1.0, 0.2, 1.0, x, F0 + 0.1, z, -a), yawBox(1.0, 0.2, 1.0, x, F1 - 0.4, z, -a));
      const [lx, lz] = pol(12.0, a);
      ceilingLight(k, lx, F1 - 0.3, lz, 1.8, RYT(a));
    }
  }

  // ------------------------------------------------------------------ radial grand stairs (bays 2 and 10)
  const RUN = 5.4, sa = Math.atan2(F1 - F0, RUN), sl = Math.hypot(RUN, F1 - F0);
  for (const a of [Math.PI / 4, (Math.PI * 5) / 4]) {
    const [sx, sz] = P(a, 0, 3.85);
    k.stairs('marble', sx, F0, sz, 3.6, F1 - F0, RUN, -a);
    for (const u of [-1.75, 1.75]) {
      const [bx, bz] = P(a, u, 3.85 + RUN / 2);
      k.box('glass', sl, 1.0, 0.06, bx, (F0 + F1) / 2 + 0.55, bz, { ry: -a, rz: sa, shadow: false });
      k.box('brass', sl, 0.06, 0.1, bx, (F0 + F1) / 2 + 1.14, bz, { ry: -a, rz: sa });
      const [gx, gz] = P(a, Math.sign(u) * 1.811, 3.85 + RUN / 2);
      glow('glow_gold', sl - 0.4, 0.07, 0.02, gx, (F0 + F1) / 2 - 0.22, gz, -a, sa);
    }
  }

  // ------------------------------------------------------------------ alcoves under the gallery (fin walls on the diagonals)
  for (let q = 0; q < 4; q++) {
    const a = Math.PI / 4 + (q * Math.PI) / 2;
    for (const s of [-1, 1]) {
      const fa = a + s * HALF;
      const [fx, fz] = pol(12.4, fa);
      k.box('marble_green', 3.2, F1 - 0.3 - F0, 0.4, fx, (F1 - 0.3 + F0) / 2, fz, { ry: -fa });
      const [ex, ez] = pol(10.789, fa);
      glow('glow_gold_soft', 0.02, 3.0, 0.14, ex, F0 + 1.8, ez, -fa);
    }
    if (q % 2 === 1) {
      // shrine alcove: lit niche, pedestal, brass urn
      B(a, 'glow_gold_soft', 2.2, 2.6, 0.02, 0, F0 + 1.9, AP_IN - 0.011, false);
      B(a, 'marble_green', 1.4, 1.1, 1.0, 0, F0 + 0.55, 13.2);
      const [ux, uz] = P(a, 0, 13.2);
      k.cyl('brass', 0.42, 0.9, ux, F0 + 1.55, uz, { rTop: 0.22, seg: 10 });
      k.light(ux * 0.9, 2.6, uz * 0.9, 'accent', 0xffc46a, 0.7, 8);
    } else {
      // crypt alcove behind the stair: store shelf + crate, mint light
      B(a, 'glow_mint_soft', 2.2, 0.5, 0.02, 0, F0 + 2.9, AP_IN - 0.011, false);
      const [hx, hz] = P(a, 0.6, 13.69);
      shelf(k, hx, F0, hz, 2.6, RYT(a));
      const [cx, cz] = P(a, -1.75, 12.7);
      crateStack(k, cx, F0, cz, 'single', RYT(a));
      k.light(ux2(a), 2.6, uz2(a), 'accent', 0x8fe8c0, 0.6, 8);
    }
  }
  function ux2(a: number) { return Math.cos(a) * 11.8; }
  function uz2(a: number) { return Math.sin(a) * 11.8; }

  // ------------------------------------------------------------------ hall cover: curved benches and braziers
  for (const a of [(Math.PI * 3) / 4, (Math.PI * 7) / 4]) {
    B(a, 'marble_green', 3.6, 1.0, 0.8, 0, F0 + 0.5, 6.4);
    B(a, 'brass', 3.7, 0.06, 0.9, 0, F0 + 1.03, 6.4);
    B(a, 'glow_gold_soft', 3.2, 0.06, 0.02, 0, F0 + 0.14, 6.4 - 0.411, false);
  }
  for (const ba of [135 - 28, 135 + 28, 315 - 28, 315 + 28]) {
    const [x, z] = pol(5.6, (ba * Math.PI) / 180);
    k.cyl('marble_green', 0.42, 1.1, x, F0 + 0.55, z, { seg: 10 });
    k.cyl('brass', 0.6, 0.22, x, F0 + 1.21, z, { seg: 10 });
    k.cyl('glow_gold', 0.46, 0.02, x, F0 + 1.331, z, { seg: 10, solid: false });
    k.light(x, 2.3, z, 'accent', 0xffc46a, 0.7, 9);
  }
  // gallery-level light sites under the cove
  for (let q = 0; q < 4; q++) { const [x, z] = pol(11.6, q * Math.PI / 2); k.light(x, 6.3, z, 'interior', 0xffc46a, 0.9, 12); }

  // ------------------------------------------------------------------ porticos on the four axes
  for (let q = 0; q < 4; q++) {
    const a = q * Math.PI / 2, front = q === 1, ry = RYT(a);
    B(a, 'marble', 8.4, F0, 4.78, 0, F0 / 2, 16.91); // porch floor, d 14.52..19.3
    B(a, STONE, 8.8, 0.6, 4.93, 0, 5.7, 16.935); // entablature / roof, d 14.47..19.4
    for (const u of [-3.7, -1.95, 1.95, 3.7]) {
      const [x, z] = P(a, u, 18.7);
      k.cyl('marble', 0.38, 5.24, x, F0 + 2.62, z, { seg: 12 });
      caps.push(yawBox(0.96, 0.2, 0.96, x, F0 + 0.1, z, ry), yawBox(0.96, 0.2, 0.96, x, 5.3, z, ry));
    }
    B(a, 'glow_warm', 6.4, 0.02, 2.6, 0, 5.389, 16.9, false);
    B(a, 'glow_gold', 8.8, 0.1, 0.02, 0, 5.7, 19.411, false);
    const [lx, lz] = P(a, 2.75, AP_OUT);
    wallLamp(k, lx, 3.7, lz, Math.cos(a), Math.sin(a));
    if (front) {
      B(a, STONE, 8.8, 2.6, 0.7, 0, 7.3, 18.65); // attic block behind the sign
    } else {
      const tri = new THREE.Shape();
      tri.moveTo(-4.4, 0); tri.lineTo(4.4, 0); tri.lineTo(0, 1.7); tri.closePath();
      const [px, pz] = P(a, 0, 19.4);
      k.mesh(STONE, new THREE.ExtrudeGeometry(tri, { depth: 4.93, bevelEnabled: false }), px, 6.0, pz, { ry, hint: 'hull' });
      const [dx, dz] = P(a, 0, 19.42);
      k.cyl('glow_gold', 0.45, 0.03, dx, 6.7, dz, { rx: Math.PI / 2, ry, seg: 12 });
    }
  }
  k.mesh('brass', merged(caps));

  // ------------------------------------------------------------------ loot
  for (const [a, d] of [[(Math.PI * 3) / 4, 11.6], [(Math.PI * 7) / 4, 11.6], [Math.PI / 4, 11.4], [(Math.PI * 5) / 4, 11.4], [Math.PI * 0.62, 7.4], [Math.PI * 1.62, 7.4]] as const) {
    const [x, z] = pol(d, a);
    k.lootAt(x, F0 + 0.3, z, 1);
  }
  k.lootAt(0, F1 + 0.3, 11.8, 1);
  k.lootAt(0, F1 + 0.3, -11.8, 1);

  const outline: [number, number][] = [];
  for (let q = 0; q < 4; q++) {
    const a = q * Math.PI / 2;
    outline.push(P(a, -4.2, 14.4), P(a, -4.2, 19.3), P(a, 4.2, 19.3), P(a, 4.2, 14.4));
    for (const m of [1.5, 2.5]) outline.push(pol(AP_OUT / Math.cos(HALF), a + m * STEP));
  }

  return {
    kit: k,
    doors: [[0, F0, 20.5], [20.5, F0, 0], [0, F0, -20.5], [-20.5, F0, 0]],
    signs: [{ x: 0, y: 7.25, z: 19.17, yaw: 0, width: 8 }],
    props: [
      { name: 'palm', x: -7.5, z: 24 }, { name: 'palm', x: 7.5, z: 24 },
      { name: 'bollard', x: -3.2, z: 23.5 }, { name: 'bollard', x: 3.2, z: 23.5 }, { name: 'bollard', x: -3.2, z: 27 }, { name: 'bollard', x: 3.2, z: 27 },
      { name: 'planter', x: -16.5, z: 16.5, ry: -Math.PI / 4 }, { name: 'planter', x: 16.5, z: 16.5, ry: Math.PI / 4 },
      { name: 'planter', x: -16.5, z: -16.5, ry: Math.PI / 4 }, { name: 'planter', x: 16.5, z: -16.5, ry: -Math.PI / 4 },
      { name: 'bench', x: -27, z: 5, ry: Math.PI / 2 }, { name: 'bench', x: 27, z: 5, ry: -Math.PI / 2 },
      { name: 'lamp', x: -24, z: 21, ry: Math.PI / 2 }, { name: 'lamp', x: 24, z: 21, ry: -Math.PI / 2 },
    ],
    hx: 19.5, hz: 19.5, height: 16.5,
    outline,
  };
};
