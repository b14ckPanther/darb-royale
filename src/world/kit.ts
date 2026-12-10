import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Physics, type ShapeHint, type Solid, type SolidKind, type Surface, FILTER } from '../physics/physics';
import { mat, tileSize } from './materials';

export interface PartOpts {
  rx?: number;
  ry?: number;
  rz?: number;
  /**
   * false = surface detail. Only paper-thin decals (<= 3.5 cm: paint, glow strips) really go without a collider,
   * because they sit flush on a solid part; any thicker detail still gets its own collider.
   */
  solid?: boolean;
  hint?: ShapeHint;
  surface?: Surface;
  shadow?: boolean;
  /** Keep the geometry's own UVs instead of world-space box mapping. */
  keepUV?: boolean;
  /** Override material instance (signs, custom shaders). */
  material?: THREE.Material;
}

export interface Opening {
  /** Centre of the opening along the wall, metres from the start point. */
  at: number;
  w: number;
  /** Sill height above wall base. 0 for doors. */
  sill?: number;
  h: number;
  /** Fill the opening with a solid glass pane. */
  glass?: boolean | string;
  /** Draw a frame around it. */
  frame?: string | false;
}

export interface WallOpts extends PartOpts {
  t?: number;
  openings?: Opening[];
}

export interface LightSite {
  pos: THREE.Vector3;
  color: number;
  intensity: number;
  range: number;
  /** 'street' lights get a ground pool decal and a volumetric cone; 'interior' ones only the pooled light. */
  kind: 'street' | 'interior' | 'sign' | 'accent';
}

export interface LootSpot {
  pos: THREE.Vector3;
  /** 0 street, 1 building, 2 building vault / best loot. */
  tier: 0 | 1 | 2;
  building?: number;
}

interface Part {
  matKey: string;
  geometry: THREE.BufferGeometry;
  local: THREE.Matrix4;
  opts: PartOpts;
}

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const cylCache = new Map<string, THREE.CylinderGeometry>();
const unitCyl = (seg: number, topRatio = 1) => {
  const k = `${seg}_${topRatio.toFixed(3)}`;
  let g = cylCache.get(k);
  if (!g) cylCache.set(k, (g = new THREE.CylinderGeometry(topRatio, 1, 1, seg, 1)));
  return g;
};

export function surfaceForMat(key: string): Surface {
  if (key.startsWith('glass')) return 'glass';
  if (key.startsWith('wood') || key === 'trunk') return 'wood';
  if (/^(metal|corrugated|container|rust|brass|chrome)/.test(key)) return 'metal';
  if (/^(tiles|marble|plaza)/.test(key)) return 'tile';
  if (/^(grass|carpet|fabric|sandbag|sand)/.test(key)) return 'grass';
  return 'concrete';
}

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _ds = new THREE.Vector3(), _dq = new THREE.Quaternion(), _dp = new THREE.Vector3();

/** A part is a collider-less decal only when flagged solid:false AND thinner than 3.5 cm. */
function isDecal(p: { opts: PartOpts; local: THREE.Matrix4; geometry: THREE.BufferGeometry }): boolean {
  if (p.opts.solid !== false) return false;
  if (p.opts.hint !== 'box' && p.opts.hint !== 'cylinder') return false;
  p.local.decompose(_dp, _dq, _ds);
  if (!p.geometry.boundingBox) p.geometry.computeBoundingBox();
  const size = p.geometry.boundingBox!.getSize(_dp);
  return Math.min(Math.abs(size.x * _ds.x), Math.abs(size.y * _ds.y), Math.abs(size.z * _ds.z)) <= 0.035;
}

/** World-space box-projected UVs so textures have a constant texel density on every part. */
export function boxProjectUV(g: THREE.BufferGeometry, tile: number) {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nor = g.getAttribute('normal') as THREE.BufferAttribute;
  let uv = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
  if (!uv) {
    uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
    g.setAttribute('uv', uv);
  }
  const s = 1 / tile;
  for (let i = 0; i < pos.count; i++) {
    _v.fromBufferAttribute(pos, i);
    _n.fromBufferAttribute(nor, i);
    const ax = Math.abs(_n.x), ay = Math.abs(_n.y), az = Math.abs(_n.z);
    if (ay >= ax && ay >= az) uv.setXY(i, _v.x * s, _v.z * s);
    else if (ax >= az) uv.setXY(i, _v.z * s, _v.y * s);
    else uv.setXY(i, _v.x * s, _v.y * s);
  }
  uv.needsUpdate = true;
}

/**
 * Triangulating a profile with collinear corners (a stair sawtooth, a wall with a redundant point) yields zero-area
 * triangles, and three.js gives those a zero-length normal. They are invisible until MSAA catches one as a sliver:
 * the shader then normalises a zero vector, the pixel becomes NaN, and the bloom blur spreads that one pixel into a
 * black block for a frame. Such triangles keep their place (removing them would open T-junctions) but take the normal
 * of the face they lie in. Returns how many vertices were repaired.
 */
export function repairDegenerateNormals(g: THREE.BufferGeometry): number {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nor = g.getAttribute('normal') as THREE.BufferAttribute;
  if (!pos || !nor) return 0;
  const isBad = (i: number) => { const l = Math.hypot(nor.getX(i), nor.getY(i), nor.getZ(i)); return !(l > 1e-6); };
  let any = false;
  for (let i = 0; i < nor.count && !any; i++) any = isBad(i);
  if (!any) return 0;
  const idx = g.index;
  const at = (i: number) => (idx ? idx.getX(i) : i);
  const count = idx ? idx.count : pos.count;
  const key = (i: number) => `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
  const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const byEdge = new Map<string, THREE.Vector3>();
  const byVertex = new Map<string, THREE.Vector3>();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const bad: number[] = [];
  for (let t = 0; t < count; t += 3) {
    const ia = at(t), ib = at(t + 1), ic = at(t + 2);
    a.fromBufferAttribute(pos, ia); b.fromBufferAttribute(pos, ib); c.fromBufferAttribute(pos, ic);
    const n = b.clone().sub(a).cross(c.sub(a));
    const twiceArea = n.length();
    if (isBad(ia) || isBad(ib) || isBad(ic) || !(twiceArea > 1e-9)) { bad.push(t); continue; }
    n.divideScalar(twiceArea);
    const ka = key(ia), kb = key(ib), kc = key(ic);
    for (const e of [edgeKey(ka, kb), edgeKey(kb, kc), edgeKey(kc, ka)]) if (!byEdge.has(e)) byEdge.set(e, n);
    for (const k of [ka, kb, kc]) if (!byVertex.has(k)) byVertex.set(k, n);
  }
  let fixed = 0;
  for (const t of bad) {
    const ids = [at(t), at(t + 1), at(t + 2)];
    const ks = ids.map(key);
    const n = byEdge.get(edgeKey(ks[0], ks[1])) ?? byEdge.get(edgeKey(ks[1], ks[2])) ?? byEdge.get(edgeKey(ks[2], ks[0]))
      ?? byVertex.get(ks[0]) ?? byVertex.get(ks[1]) ?? byVertex.get(ks[2]);
    for (const i of ids) {
      if (!isBad(i)) continue;
      if (n) nor.setXYZ(i, n.x, n.y, n.z); else nor.setXYZ(i, 0, 1, 0);
      fixed++;
    }
  }
  if (fixed) nor.needsUpdate = true;
  return fixed;
}

/** Normalises a geometry so it can be merged with others (indexed, position+normal+uv only). */
function normalise(g: THREE.BufferGeometry): THREE.BufferGeometry {
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
  }
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  repairDegenerateNormals(g);
  if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
  if (!g.index) {
    const n = g.getAttribute('position').count;
    const idx = new Uint32Array(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    g.setIndex(new THREE.BufferAttribute(idx, 1));
  }
  g.morphAttributes = {};
  return g;
}

export interface BuildCtx {
  scene: THREE.Object3D;
  physics: Physics;
}

/**
 * Accumulates model parts for one structure in local coordinates, then on build():
 *  - generates a collider from every solid part's geometry,
 *  - merges visuals per material into a handful of draw calls.
 */
export class Kit {
  parts: Part[] = [];
  lights: LightSite[] = [];
  loot: LootSpot[] = [];
  readonly root = new THREE.Matrix4();
  private rootQ = new THREE.Quaternion();

  constructor(public name: string, public kind: SolidKind, public ox = 0, public oz = 0, public rotY = 0, public oy = 0) {
    this.rootQ.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
    this.root.compose(new THREE.Vector3(ox, oy, oz), this.rootQ, new THREE.Vector3(1, 1, 1));
  }

  toWorld(x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(x, y, z).applyMatrix4(this.root);
  }

  add(matKey: string, geometry: THREE.BufferGeometry, local: THREE.Matrix4, opts: PartOpts = {}): this {
    this.parts.push({ matKey, geometry, local, opts });
    return this;
  }

  /** Box by centre + size. */
  box(matKey: string, sx: number, sy: number, sz: number, cx: number, cy: number, cz: number, opts: PartOpts = {}): this {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, cy, cz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0, 'YXZ')),
      new THREE.Vector3(sx, sy, sz),
    );
    return this.add(matKey, UNIT_BOX, m, { hint: 'box', ...opts });
  }

  /** Box by min corner + size (handy for floor plans). */
  slab(matKey: string, x0: number, y0: number, z0: number, sx: number, sy: number, sz: number, opts: PartOpts = {}): this {
    return this.box(matKey, sx, sy, sz, x0 + sx / 2, y0 + sy / 2, z0 + sz / 2, opts);
  }

  /** Upright cylinder / cone frustum by centre. */
  cyl(matKey: string, r: number, h: number, cx: number, cy: number, cz: number, opts: PartOpts & { rTop?: number; seg?: number } = {}): this {
    const ratio = opts.rTop !== undefined ? opts.rTop / r : 1;
    const g = unitCyl(opts.seg ?? 14, ratio);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, cy, cz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0, 'YXZ')),
      new THREE.Vector3(r, h, r),
    );
    const tilted = !!(opts.rx || opts.rz);
    return this.add(matKey, g, m, { hint: tilted || ratio !== 1 ? 'hull' : 'cylinder', ...opts });
  }

  /** Arbitrary geometry at a local transform. Defaults to a triangle-mesh collider built from its vertices. */
  mesh(matKey: string, geometry: THREE.BufferGeometry, x = 0, y = 0, z = 0, opts: PartOpts & { scale?: number | THREE.Vector3 } = {}): this {
    const sc = opts.scale === undefined ? new THREE.Vector3(1, 1, 1) : typeof opts.scale === 'number' ? new THREE.Vector3(opts.scale, opts.scale, opts.scale) : opts.scale;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0, 'YXZ')),
      sc,
    );
    return this.add(matKey, geometry, m, { hint: 'trimesh', ...opts });
  }

  /**
   * Straight wall from (x1,z1) to (x2,z2) with door/window openings cut out.
   * Every remaining piece is its own box part, so each gets its own collider.
   */
  wall(matKey: string, x1: number, z1: number, x2: number, z2: number, y0: number, h: number, opts: WallOpts = {}): this {
    const t = opts.t ?? 0.3;
    const dx = x2 - x1, dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) return this;
    const ry = Math.atan2(-dz, dx);
    const ux = dx / len, uz = dz / len;
    const { openings: _o, t: _t, ...partOpts } = opts;
    const piece = (key: string, a: number, b: number, yb: number, yt: number, thick = t, po: PartOpts = partOpts) => {
      if (b - a < 0.01 || yt - yb < 0.01) return;
      const mid = (a + b) / 2;
      this.box(key, b - a, yt - yb, thick, x1 + ux * mid, y0 + (yb + yt) / 2, z1 + uz * mid, { ...po, ry });
    };
    const ops = [...(opts.openings ?? [])].sort((a, b) => a.at - b.at);
    let cursor = 0;
    for (const o of ops) {
      const a = Math.max(0, o.at - o.w / 2), b = Math.min(len, o.at + o.w / 2);
      const sill = o.sill ?? 0;
      const top = Math.min(h, sill + o.h);
      piece(matKey, cursor, a, 0, h);
      piece(matKey, a, b, 0, sill);
      piece(matKey, a, b, top, h);
      if (o.glass) piece(typeof o.glass === 'string' ? o.glass : 'glass', a, b, sill, top, 0.06, { ...partOpts, shadow: false });
      const frame = o.frame === undefined ? 'metal_trim' : o.frame;
      if (frame) {
        const f = 0.08, ft = t + 0.06;
        const det: PartOpts = { ...partOpts, solid: false };
        piece(frame, a - f, a, sill, top + f, ft, det);
        piece(frame, b, b + f, sill, top + f, ft, det);
        piece(frame, a, b, top, top + f, ft, det);
        if (sill > 0) piece(frame, a - f, b + f, sill - f, sill, ft + 0.06, det);
      }
      cursor = b;
    }
    piece(matKey, cursor, len, 0, h);
    return this;
  }

  /** Closed rectangular shell of four walls. openings keyed by side: n (z-), s (z+), w (x-), e (x+). */
  room(matKey: string, x0: number, z0: number, x1: number, z1: number, y0: number, h: number, sides: Partial<Record<'n' | 's' | 'w' | 'e', Opening[] | false>> = {}, opts: WallOpts = {}): this {
    const t = opts.t ?? 0.3;
    const hT = t / 2;
    if (sides.n !== false) this.wall(matKey, x0, z0 + hT, x1, z0 + hT, y0, h, { ...opts, openings: sides.n || [] });
    if (sides.s !== false) this.wall(matKey, x0, z1 - hT, x1, z1 - hT, y0, h, { ...opts, openings: sides.s || [] });
    if (sides.w !== false) this.wall(matKey, x0 + hT, z0 + t, x0 + hT, z1 - t, y0, h, { ...opts, openings: sides.w || [] });
    if (sides.e !== false) this.wall(matKey, x1 - hT, z0 + t, x1 - hT, z1 - t, y0, h, { ...opts, openings: sides.e || [] });
    return this;
  }

  /**
   * Staircase rising along +X in local stair space, rotated by ry. Visual steps are one sawtooth mesh;
   * its collider is the convex hull of that mesh, i.e. a clean ramp wedge.
   */
  stairs(matKey: string, x: number, y: number, z: number, width: number, rise: number, run: number, ry = 0, opts: PartOpts = {}): this {
    const steps = Math.max(2, Math.round(rise / 0.19));
    const sh = rise / steps, sd = run / steps;
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    for (let i = 0; i < steps; i++) {
      shape.lineTo(i * sd, (i + 1) * sh);
      shape.lineTo((i + 1) * sd, (i + 1) * sh);
    }
    shape.lineTo(run, 0);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
    g.translate(0, 0, -width / 2);
    return this.mesh(matKey, g, x, y, z, { hint: 'hull', ...opts, ry });
  }

  light(x: number, y: number, z: number, kind: LightSite['kind'] = 'interior', color = 0xffc46a, intensity = 1, range = 12): this {
    this.lights.push({ pos: this.toWorld(x, y, z), color, intensity, range, kind });
    return this;
  }

  /** Project cache: a solid chest (collider from its body) holding the building's best loot. */
  cache(x: number, y: number, z: number, ry = 0): this {
    this.box('metal_dark', 1.2, 0.86, 0.8, x, y + 0.43, z, { ry });
    this.box('brass', 1.26, 0.06, 0.86, x, y + 0.2, z, { ry, solid: false });
    this.box('brass', 0.1, 0.5, 0.88, x, y + 0.45, z, { ry, solid: false });
    this.box('glow_gold', 0.16, 0.12, 0.03, x + Math.sin(ry) * 0.41, y + 0.55, z + Math.cos(ry) * 0.41, { ry, solid: false });
    this.loot.push({ pos: this.toWorld(x, y, z), tier: 2 });
    this.light(x, y + 1.6, z, 'accent', 0xffc46a, 0.5, 7);
    return this;
  }

  lootAt(x: number, y: number, z: number, tier: 0 | 1 | 2 = 1): this {
    this.loot.push({ pos: this.toWorld(x, y, z), tier });
    return this;
  }

  /** Generate colliders from the parts and add merged meshes to the scene. */
  build(ctx: BuildCtx, into?: Solid): Solid {
    const solid = into ?? ctx.physics.createSolid(this.name, this.kind);
    const buckets = new Map<string, { material: THREE.Material; shadow: boolean; geos: THREE.BufferGeometry[] }>();
    const world = new THREE.Matrix4();
    let details = 0;
    for (const p of this.parts) {
      world.multiplyMatrices(this.root, p.local);
      const surface = p.opts.surface ?? surfaceForMat(p.matKey);
      if (!isDecal(p)) {
        ctx.physics.addStaticPart(solid, {
          geometry: p.geometry, matrix: world.clone(), hint: p.opts.hint ?? 'trimesh', surface, glass: surface === 'glass',
        }, this.kind === 'boundary' ? FILTER.boundaryCollider : FILTER.worldCollider);
      } else details++;
      const g = normalise(p.geometry.clone());
      g.applyMatrix4(world);
      if (!p.opts.keepUV) boxProjectUV(g, tileSize(p.matKey));
      const material = p.opts.material ?? mat(p.matKey);
      const isGlass = p.matKey.startsWith('glass') && p.matKey !== 'glass_dark';
      const shadow = p.opts.shadow ?? (!isGlass && !p.matKey.startsWith('glow'));
      const key = `${material.uuid}|${shadow ? 1 : 0}`;
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { material, shadow, geos: [] }));
      b.geos.push(g);
    }
    for (const b of buckets.values()) {
      const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      if (!merged) continue;
      for (const g of b.geos) if (g !== merged) g.dispose();
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      const mesh = new THREE.Mesh(merged, b.material);
      mesh.name = `${this.name}:${(b.material as THREE.Material).name}`;
      mesh.castShadow = b.shadow;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.userData.solidId = solid.id;
      if ((b.material as THREE.Material).transparent) mesh.renderOrder = 2;
      ctx.scene.add(mesh);
      solid.visuals.push(mesh);
    }
    solid.meta.parts = (solid.meta.parts ?? 0) + this.parts.length;
    solid.meta.details = (solid.meta.details ?? 0) + details;
    this.parts.length = 0;
    return solid;
  }
}

// ------------------------------------------------------------------ instanced props

export interface Placement {
  x: number;
  y?: number;
  z: number;
  ry?: number;
  scale?: number;
}

export interface PropSetOpts {
  destructible?: boolean;
  /** Tags copied onto every instance's solid ('cover', 'tall', ...). */
  tags?: string[];
}

/**
 * A prop prototype (authored once with a Kit in local space) drawn many times with InstancedMesh.
 * Each placed instance still gets its own colliders generated from the prototype's part geometry.
 */
export class PropSet {
  meshes: THREE.InstancedMesh[] = [];
  solids: Solid[] = [];
  private partList: Part[];
  lightsLocal: LightSite[];

  constructor(public name: string, proto: Kit, private opts: PropSetOpts = {}) {
    this.partList = proto.parts.slice();
    this.lightsLocal = proto.lights.slice();
  }

  place(ctx: BuildCtx, placements: Placement[], lightsOut?: LightSite[]): Solid[] {
    if (!placements.length) return [];
    const buckets = new Map<string, { material: THREE.Material; shadow: boolean; geos: THREE.BufferGeometry[] }>();
    for (const p of this.partList) {
      const g = normalise(p.geometry.clone());
      g.applyMatrix4(p.local);
      if (!p.opts.keepUV) boxProjectUV(g, tileSize(p.matKey));
      const material = p.opts.material ?? mat(p.matKey);
      const isGlass = p.matKey.startsWith('glass') && p.matKey !== 'glass_dark';
      const shadow = p.opts.shadow ?? (!isGlass && !p.matKey.startsWith('glow'));
      const key = `${material.uuid}|${shadow ? 1 : 0}`;
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { material, shadow, geos: [] }));
      b.geos.push(g);
    }
    const start = this.solids.length;
    const meshes: THREE.InstancedMesh[] = [];
    for (const b of buckets.values()) {
      const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      if (!merged) continue;
      const im = new THREE.InstancedMesh(merged, b.material, placements.length);
      im.name = `${this.name}:${(b.material as THREE.Material).name}`;
      im.castShadow = b.shadow;
      im.receiveShadow = true;
      im.userData.propSet = this.name;
      meshes.push(im);
      this.meshes.push(im);
      ctx.scene.add(im);
    }
    const m = new THREE.Matrix4(), world = new THREE.Matrix4();
    const q = new THREE.Quaternion(), s = new THREE.Vector3(), pos = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    placements.forEach((pl, i) => {
      q.setFromAxisAngle(up, pl.ry ?? 0);
      const sc = pl.scale ?? 1;
      m.compose(pos.set(pl.x, pl.y ?? 0, pl.z), q, s.set(sc, sc, sc));
      for (const im of meshes) im.setMatrixAt(i, m);
      const solid = ctx.physics.createSolid(`${this.name}#${start + i}`, 'prop');
      solid.instanceId = i;
      solid.visuals = meshes;
      solid.destructible = !!this.opts.destructible;
      for (const t of this.opts.tags ?? []) solid.tags.add(t);
      solid.meta.propSet = this.name;
      solid.meta.matrix = m.clone();
      let details = 0;
      for (const p of this.partList) {
        if (isDecal(p)) { details++; continue; }
        world.multiplyMatrices(m, p.local);
        ctx.physics.addStaticPart(solid, {
          geometry: p.geometry, matrix: world.clone(), hint: p.opts.hint ?? 'trimesh',
          surface: p.opts.surface ?? surfaceForMat(p.matKey),
        });
      }
      solid.meta.parts = this.partList.length;
      solid.meta.details = details;
      this.solids.push(solid);
      if (lightsOut) {
        for (const l of this.lightsLocal) lightsOut.push({ ...l, pos: l.pos.clone().applyMatrix4(m) });
      }
    });
    for (const im of meshes) {
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      im.computeBoundingBox();
    }
    return this.solids.slice(start);
  }

  rebuildColliders(ctx: BuildCtx, solid: Solid) {
    const m = solid.meta.matrix as THREE.Matrix4;
    const world = new THREE.Matrix4();
    for (const p of this.partList) {
      if (isDecal(p)) continue;
      world.multiplyMatrices(m, p.local);
      ctx.physics.addStaticPart(solid, {
        geometry: p.geometry, matrix: world.clone(), hint: p.opts.hint ?? 'trimesh',
        surface: p.opts.surface ?? surfaceForMat(p.matKey),
      });
    }
  }
}

/** Bring a destroyed prop instance back (match restart): visuals and colliders from the prototype parts. */
export function restoreInstance(ctx: BuildCtx, set: PropSet, solid: Solid) {
  if (solid.instanceId === undefined || !solid.destroyed) return;
  const m = solid.meta.matrix as THREE.Matrix4;
  for (const v of solid.visuals) {
    const im = v as THREE.InstancedMesh;
    if (im.isInstancedMesh) { im.setMatrixAt(solid.instanceId, m); im.instanceMatrix.needsUpdate = true; }
  }
  set.rebuildColliders(ctx, solid);
  solid.destroyed = false;
  solid.meta.hp = undefined;
}

/** Hide one instance of an instanced prop (destruction). */
export function hideInstance(solid: Solid) {
  if (solid.instanceId === undefined) return;
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (const v of solid.visuals) {
    const im = v as THREE.InstancedMesh;
    if (im.isInstancedMesh) {
      im.setMatrixAt(solid.instanceId, zero);
      im.instanceMatrix.needsUpdate = true;
    }
  }
}
