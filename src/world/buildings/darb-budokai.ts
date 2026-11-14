import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Builder } from '../buildings';
import type { RoomConfig } from '../../config/projects';
import { glowMat } from '../materials';
import { counter, plant, sofa, wallLamp } from '../furnish';
import { accentLight, accentStrip, logoPlate, mural, nameSign, neonBar, paintMat, plaque, poster, screen } from '../brand';

/**
 * Project 6 — the arena.
 * A 16-sided stone drum under a ribbed verdigris dome with a glowing lantern, entered through four porticos.
 * Inside: a roped tournament ring under a centre-hung four-sided scoreboard (the project's screens), radial
 * grand stairs to a spectator gallery at +4.2 m, tiered benches in the window bays, and two side rooms under
 * the gallery for the companion projects (a pod lounge and a small service-mesh room), each with its own sign.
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

export const build: Builder = (k, _lot, _index, project) => {
  const STONE = 'plaster_cream';
  const A = project.accent, A2 = project.accent2;
  /** Glow strip in a bay frame, lying flush on a solid part. */
  const S = (a: number, color: number, sx: number, sy: number, sz: number, u: number, y: number, d: number, intensity = 1.8) => {
    const [x, z] = P(a, u, d);
    accentStrip(k, color, sx, sy, sz, x, y, z, RYT(a), intensity);
  };
  /** Linear fixture under the gallery in a brand colour. */
  const fixture = (x: number, z: number, ry: number, color: number, len = 1.8, intensity = 1) => {
    k.box('metal_trim', len, 0.07, 0.24, x, F1 - 0.335, z, { ry });
    accentStrip(k, color, len - 0.1, 0.012, 0.18, x, F1 - 0.376, z, ry, 2.2);
    k.light(x, F1 - 0.8, z, 'interior', color, intensity, 11);
  };
  const glow = (mat: string, sx: number, sy: number, sz: number, x: number, y: number, z: number, ry = 0, rz = 0) => k.box(mat, sx, sy, sz, x, y, z, { ry, rz, solid: false });
  /** Box in a bay frame. */
  const B = (a: number, mat: string, sx: number, sy: number, sz: number, u: number, y: number, d: number, solid = true) => {
    const [x, z] = P(a, u, d);
    k.box(mat, sx, sy, sz, x, y, z, solid ? { ry: RYT(a) } : { ry: RYT(a), solid: false });
  };

  // ------------------------------------------------------------------ floor + dais
  k.cyl('marble', 14.8, F0, 0, F0 / 2, 0, { seg: N, ry: HALF, hint: 'hull' });
  // the tournament ring: a square stone platform set on the diagonals (its sides face the stairs and the rooms,
  // its corners point at the four doors), corner posts, three ropes with a gateway in the middle of every side
  const RT = F0 + 0.3, RA = 3.1;
  k.box('marble_green', RA * 2, 0.22, RA * 2, 0, F0 + 0.11, 0, { ry: Math.PI / 4 });
  k.box('tiles', RA * 2, 0.08, RA * 2, 0, RT - 0.04, 0, { ry: Math.PI / 4 });
  k.cyl('glow_gold', 1.5, 0.012, 0, RT + 0.006, 0, { seg: 24, solid: false, shadow: false, material: glowMat(A2, 1.2) });
  k.cyl('tiles', 1.42, 0.012, 0, RT + 0.018, 0, { seg: 24, solid: false });
  k.cache(0, RT, 0, 0);
  const ropes: THREE.BufferGeometry[] = [], postCaps: THREE.BufferGeometry[] = [];
  for (let q = 0; q < 4; q++) {
    const a = Math.PI / 4 + (q * Math.PI) / 2;
    S(a, A, RA * 2 - 0.3, 0.08, 0.012, 0, F0 + 0.11, RA + 0.007, 2);
    S(a, A2, 5.37, 0.012, 0.07, 0, RT + 0.007, 2.65, 1.3);
    const [x1, z1] = pol(4.0, q * Math.PI / 2), [x2, z2] = pol(4.0, (q + 1) * Math.PI / 2);
    const dx = x2 - x1, dz = z2 - z1, ry = Math.atan2(-dz, dx);
    k.cyl('metal_trim', 0.13, 1.75, x1, RT + 0.875, z1, { seg: 10 });
    postCaps.push(new THREE.CylinderGeometry(0.15, 0.15, 0.14, 10).translate(x1, RT + 1.78, z1));
    for (const [f0, f1] of [[0, 0.27], [0.73, 1]]) {
      const fm = (f0 + f1) / 2, fp = f0 === 0 ? f1 : f0;
      for (const h of [0.5, 0.9, 1.3]) ropes.push(yawBox(Math.hypot(dx, dz) * (f1 - f0), 0.06, 0.06, x1 + dx * fm, RT + h, z1 + dz * fm, ry));
      k.cyl('metal_trim', 0.07, 1.45, x1 + dx * fp, RT + 0.725, z1 + dz * fp, { seg: 8 });
    }
    // light on the ring corner + inlaid light line from the ring to each door
    const [lx, lz] = pol(5.3, q * Math.PI / 2);
    accentLight(k, A, lx, 2.3, lz, 0.7, 9);
    const [x, z] = P(q * Math.PI / 2, 0, 9.1);
    accentStrip(k, A, 0.14, 0.012, 8.8, x, F0 + 0.007, z, RYT(q * Math.PI / 2), 1.2);
  }
  k.mesh('rubber', merged(ropes), 0, 0, 0, { material: paintMat(A, 0.5, 0.1, 0.7) });
  k.mesh('glow_gold', merged(postCaps), 0, 0, 0, { material: glowMat(A, 2) });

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
      S(a, A, 3.2, 0.1, 0.02, 0, F0 + 3.42, AP + 0.321, 2);
      S(a, A, 3.2, 0.1, 0.02, 0, F0 + 3.42, AP - 0.321, 2);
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
  k.mesh('glow_gold', merged(corniceGeo), 0, 0, 0, { material: glowMat(A, 2) });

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
  for (let q = 0; q < 4; q++) { const [x, z] = pol(3.4, Math.PI / 4 + q * Math.PI / 2); k.cyl('metal_trim', 0.03, 4.0, x, 10.6, z, { seg: 6 }); }
  // centre-hung scoreboard over the ring: the world map faces the main entrance, the other screens face the other doors
  const JY = 7.0, JW = 4.9;
  k.box('metal_trim', JW, 3.2, JW, 0, JY, 0);
  for (let i = 0; i < 4; i++) {
    const ry = (i * Math.PI) / 2;
    screen(k, project, i, Math.sin(ry) * (JW / 2), JY, Math.cos(ry) * (JW / 2), 4.6, ry, { frame: false, light: 0, intensity: 1.1 });
  }
  for (const s of [-1, 1]) neonBar(k, A, JW + 0.08, 0.1, JW + 0.08, 0, JY + s * 1.55, 0, 0, 1.8);
  k.box('glow_warm', 3.6, 0.02, 3.6, 0, JY - 1.611, 0, { solid: false });
  k.light(0, 4.9, 0, 'interior', A2, 1.6, 18);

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
      if (i % 8 !== 6) S(a, A, 3.5, 0.1, 0.02, 0, F1 - 0.15, GAL_IN * Math.cos(HALF) - 0.011, 1.3);
    }
    if (i % 2 === 1) {
      const [x, z] = pol(9.75, a);
      k.cyl('marble', 0.4, F1 - 0.3 - F0, x, (F1 - 0.3 + F0) / 2, z, { seg: 12 });
      caps.push(yawBox(1.0, 0.2, 1.0, x, F0 + 0.1, z, -a), yawBox(1.0, 0.2, 1.0, x, F1 - 0.4, z, -a));
      const [lx, lz] = pol(12.0, a);
      fixture(lx, lz, RYT(a), i % 4 === 1 ? A : A2);
      // tiered spectator benches against the wall of every window bay
      B(a, 'wood_dark', 3.4, 0.4, 0.7, 0, F0 + 0.2, 12.75);
      B(a, 'wood_dark', 3.4, 0.8, 0.8, 0, F0 + 0.4, 13.55);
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
      k.box('glow_gold', sl - 0.4, 0.07, 0.02, gx, (F0 + F1) / 2 - 0.22, gz, { ry: -a, rz: sa, solid: false, shadow: false, material: glowMat(A, 1.8) });
    }
  }

  // ------------------------------------------------------------------ champions' alcoves behind the two stairs (fin walls on the diagonals)
  for (const a of [Math.PI / 4, (Math.PI * 5) / 4]) {
    for (const s of [-1, 1]) {
      const fa = a + s * HALF;
      const [fx, fz] = pol(12.4, fa);
      k.box('marble_green', 3.2, F1 - 0.3 - F0, 0.4, fx, (F1 - 0.3 + F0) / 2, fz, { ry: -fa });
      const [ex, ez] = pol(10.789, fa);
      glow('glow_gold_soft', 0.02, 3.0, 0.14, ex, F0 + 1.8, ez, -fa);
    }
    const [px, pz] = P(a, 0, AP_IN);
    logoPlate(k, project, px, F0 + 2.0, pz, 1.7, RYT(a), 'marble_green');
    for (const y of [0.85, 3.15]) S(a, A, 3.0, 0.06, 0.012, 0, F0 + y, AP_IN - 0.007);
    accentLight(k, A, Math.cos(a) * 11.8, 2.6, Math.sin(a) * 11.8, 0.7, 8);
  }

  // ------------------------------------------------------------------ the two rooms under the gallery (bays 6 and 14)
  /** Rectangular room against the outer wall: glazed front with an open doorway under a canopy that carries its sign. */
  const room = (a: number, rp: RoomConfig, hall: [number, number]) => {
    const H = F1 - 0.3 - F0, D0 = 8.4, C = rp.accent;
    const tangent = (s: number) => (s < 0 ? Math.PI - a : -a); // yaw of a face that looks along -u / +u
    B(a, 'metal_trim', 5.8, H - 2.75, 0.3, 0, F0 + 2.75 + (H - 2.75) / 2, D0);
    B(a, 'marble', 5.8, 0.3, 1.3, 0, F1 - 0.16, 8.75); // canopy roofing the part of the room in front of the gallery
    S(a, C, 5.8, 0.08, 0.012, 0, F1 - 0.16, 8.093, 2.2);
    for (const s of [-1, 1]) {
      B(a, 'plaster_deep', 0.3, H, 5.7, s * 2.75, F0 + H / 2, 11.1);
      B(a, 'brass', 0.2, 2.75, 0.34, s * 1.4, F0 + 1.375, D0);
      B(a, 'glass', 1.1, 2.75, 0.08, s * 2.05, F0 + 1.375, D0);
      S(a, C, 0.08, 2.6, 0.012, s * 1.4, F0 + 1.35, D0 - 0.177, 2.2);
      S(a, C, 0.012, 0.05, 5.2, s * 2.593, F0 + 0.1, 11.2, 1.6);
      // the hall side of the room walls carries the arena's own screens, one facing each door
      const [hx, hz] = P(a, s * 2.9, 11.0);
      screen(k, project, hall[s < 0 ? 0 : 1], hx, F0 + 2.1, hz, 3.6, tangent(s), { frame: false, light: 0 });
      const [ax, az] = P(a, s * 4.2, 11.0);
      accentLight(k, A, ax, 3.4, az, 0.6, 9);
    }
    const [sx, sz] = P(a, 0, D0 - 0.35);
    nameSign(k, rp, sx, F0 + 3.24, sz, 3.2, RYT(a));
    const [mx, mz] = P(a, 0, AP_IN);
    mural(k, rp.images.art!, mx, F0 + 2.2, mz, 3.4, RYT(a), 1.6, 0.9);
    const [ix, iz] = P(a, -2.48, 11.6), [jx, jz] = P(a, 2.48, 12.0), [qx, qz] = P(a, 2.54, 9.6);
    screen(k, rp, 0, ix, F0 + 1.85, iz, 2.6, tangent(1), { light: 0 });
    screen(k, rp, 1, jx, F0 + 1.85, jz, 2.2, tangent(-1), { light: 0 });
    plaque(k, rp, qx, F0 + 1.5, qz, tangent(-1), 1.3);
    const [cx, cz] = P(a, 0, 11.3);
    fixture(cx, cz, RYT(a), C, 2.4, 1.1);
  };
  const rooms = project.rooms ?? [];
  if (rooms[0]) {
    // pod lounge: glowing pocket-sized pods on pedestals, a sofa facing the screen
    const a = (Math.PI * 3) / 4, rp = rooms[0];
    room(a, rp, [0, 2]);
    const pods: THREE.BufferGeometry[] = [], rings: THREE.BufferGeometry[] = [];
    for (const u of [-1.5, 0, 1.5]) {
      const [x, z] = P(a, u, 13.2);
      k.cyl('marble_green', 0.24, 1.0, x, F0 + 0.5, z, { seg: 10 });
      rings.push(new THREE.CylinderGeometry(0.17, 0.2, 0.06, 10).translate(x, F0 + 1.03, z));
      pods.push(new THREE.CapsuleGeometry(0.1, 0.2, 3, 10).translate(x, F0 + 1.28, z));
    }
    k.mesh('brass', merged(rings));
    k.mesh('glow_gold', merged(pods), 0, 0, 0, { material: glowMat(rp.accent, 1.8) });
    const [sx, sz] = P(a, 1.75, 11.2);
    sofa(k, sx, F0, sz, Math.PI - a);
    const [px, pz] = P(a, -2.1, 9.2);
    plant(k, px, F0, pz, 0.9);
    S(a, rp.accent2, 3.4, 0.05, 0.012, 0, F0 + 0.9, AP_IN - 0.007, 2);
  }
  if (rooms[1]) {
    // service-mesh room: small server cabinets around the walls, light roads on the floor between them
    const a = (Math.PI * 7) / 4, rp = rooms[1];
    room(a, rp, [1, 3]);
    const nodes: [number, number][] = [[-2.2, 9.1], [2.2, 9.1], [-2.2, 13.4], [2.2, 13.4], [0, 13.5]];
    const roads: THREE.BufferGeometry[] = [], dots: THREE.BufferGeometry[] = [];
    const road = ([u1, d1]: [number, number], [u2, d2]: [number, number]) => {
      const [x1, z1] = P(a, u1, d1), [x2, z2] = P(a, u2, d2);
      roads.push(yawBox(Math.hypot(x2 - x1, z2 - z1), 0.012, 0.06, (x1 + x2) / 2, F0 + 0.007, (z1 + z2) / 2, Math.atan2(-(z2 - z1), x2 - x1)));
      for (const t of [0.3, 0.62]) dots.push(yawBox(0.13, 0.012, 0.13, x1 + (x2 - x1) * t, F0 + 0.02, z1 + (z2 - z1) * t, RYT(a)));
    };
    const hub: [number, number] = [0, 11.2];
    for (const n of nodes) {
      const [x, z] = P(a, n[0], n[1]);
      k.box('metal_dark', 0.6, 0.95, 0.6, x, F0 + 0.475, z, { ry: RYT(a) });
      accentStrip(k, rp.accent, 0.42, 0.012, 0.42, x, F0 + 0.957, z, RYT(a), 1.8);
      road(n, hub);
    }
    road(nodes[0], nodes[2]); road(nodes[1], nodes[3]); road(nodes[2], nodes[4]); road(nodes[4], nodes[3]);
    k.mesh('glow_gold', merged(roads), 0, 0, 0, { solid: false, hint: 'box', shadow: false, material: glowMat(rp.accent, 1.5) });
    k.mesh('glow_gold', merged(dots), 0, 0, 0, { solid: false, hint: 'box', shadow: false, material: glowMat(rp.accent2, 3) });
    const [hx, hz] = P(a, hub[0], hub[1]);
    k.cyl('glow_gold', 0.3, 0.012, hx, F0 + 0.02, hz, { seg: 12, solid: false, shadow: false, material: glowMat(rp.accent2, 2.4) });
  }

  // ------------------------------------------------------------------ hall: judges' tables facing the ring, stelae inside the main door
  for (const a of [(Math.PI * 3) / 4, (Math.PI * 7) / 4]) {
    const [x, z] = P(a, 0, 5.4);
    counter(k, x, F0, z, 3.2, RYT(a));
  }
  for (const s of [-1, 1]) k.box('marble_green', 1.7, 2.3, 0.3, s * 3.0, F0 + 1.15, 10.4);
  plaque(k, project, -3.0, F0 + 1.5, 10.61, 0, 1.3);
  poster(k, project, 3.0, F0 + 1.25, 10.61, 0, 1.2);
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
    S(a, A, 8.8, 0.1, 0.02, 0, 5.7, 19.411, 2);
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

  // ------------------------------------------------------------------ outside: artwork on the solid diagonal bays
  const outside = (a: number, image: string, w: number, aspect: number) => {
    const [x, z] = P(a, 0, AP_OUT);
    mural(k, image, x, F0 + 2.0, z, w, RYT(a) + Math.PI, aspect, 0.8);
  };
  outside(Math.PI / 4, project.images.art!, 4.2, 1.6);
  outside((Math.PI * 5) / 4, project.images.billboard, 4.4, 2);
  if (rooms[0]) outside((Math.PI * 3) / 4, rooms[0].images.poster, 2.3, 2 / 3);
  if (rooms[1]) outside((Math.PI * 7) / 4, rooms[1].images.poster, 2.3, 2 / 3);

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
