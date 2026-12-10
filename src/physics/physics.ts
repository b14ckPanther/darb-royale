import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

export { RAPIER };

/** Collision group bits. */
export const GROUP = {
  WORLD: 0x0001, // static level geometry
  PLAYER: 0x0002,
  BOT: 0x0004,
  VEHICLE: 0x0008,
  DYNPROP: 0x0010, // debris / knocked-over props
  TESTER: 0x0020, // collision-suite probes
  WATER: 0x0040, // seabed etc. (still solid, tagged for surface lookups)
  BOUNDARY: 0x0080, // outer containment field
} as const;

export const groups = (member: number, filter: number) => (((member & 0xffff) << 16) | (filter & 0xffff)) >>> 0;

const SOLID_WORLD = GROUP.WORLD | GROUP.WATER | GROUP.BOUNDARY;
export const FILTER = {
  /** What level geometry collides with. */
  worldCollider: groups(GROUP.WORLD, 0xffff),
  boundaryCollider: groups(GROUP.BOUNDARY, 0xffff),
  /**
   * Character capsule (a kinematic body moved by the character controller). The controller's own queries use
   * `characterMove`, which treats vehicles and loose props as obstacles; the solver must NOT also resolve
   * capsule-vs-car contacts, or a person would stop a moving car like a steel post.
   */
  character: (bit: number) => groups(bit, SOLID_WORLD),
  /** Character controller movement query. */
  characterMove: groups(0xffff, SOLID_WORLD | GROUP.VEHICLE | GROUP.DYNPROP),
  /** Shots hit everything solid plus characters and vehicles. */
  shot: groups(0xffff, SOLID_WORLD | GROUP.PLAYER | GROUP.BOT | GROUP.VEHICLE | GROUP.DYNPROP),
  /** Line of sight / camera: level + vehicles only. */
  sight: groups(0xffff, SOLID_WORLD | GROUP.VEHICLE),
  worldOnly: groups(0xffff, SOLID_WORLD),
  staticAndDyn: groups(0xffff, SOLID_WORLD | GROUP.DYNPROP | GROUP.VEHICLE),
  vehicle: groups(GROUP.VEHICLE, SOLID_WORLD | GROUP.PLAYER | GROUP.BOT | GROUP.DYNPROP | GROUP.VEHICLE),
  vehicleWheels: groups(0xffff, SOLID_WORLD | GROUP.DYNPROP),
  dynProp: groups(GROUP.DYNPROP, SOLID_WORLD | GROUP.DYNPROP | GROUP.VEHICLE | GROUP.PLAYER | GROUP.BOT),
  tester: groups(GROUP.TESTER, SOLID_WORLD),
};

export type Surface = 'concrete' | 'metal' | 'wood' | 'grass' | 'water' | 'tile' | 'glass' | 'energy';
export type ShapeHint = 'box' | 'cylinder' | 'hull' | 'trimesh';
export type SolidKind = 'building' | 'prop' | 'ground' | 'boundary' | 'vehicle';

/** One physical thing in the level: a building, a prop instance, the ground, etc. */
export interface Solid {
  id: number;
  name: string;
  kind: SolidKind;
  colliders: RAPIER.Collider[];
  aabb: THREE.Box3;
  /** Render objects this solid owns (used by the collision suite to compare visuals with physics). */
  visuals: THREE.Object3D[];
  /** For instanced props: which instance of `visuals[*]` this is. */
  instanceId?: number;
  destructible?: boolean;
  destroyed?: boolean;
  tags: Set<string>;
  meta: Record<string, any>;
}

export interface ColliderInfo {
  solid?: Solid;
  surface: Surface;
  /** Gameplay owner (Combatant / Vehicle). */
  entity?: any;
  glass?: boolean;
}

export interface RayHit {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  dist: number;
  collider: RAPIER.Collider;
  info: ColliderInfo | undefined;
}

export interface PartDesc {
  geometry: THREE.BufferGeometry;
  /** World matrix of the geometry. */
  matrix: THREE.Matrix4;
  hint: ShapeHint;
  surface: Surface;
  glass?: boolean;
}

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _c = new THREE.Vector3();
const _h = new THREE.Vector3();
const _v = new THREE.Vector3();
const _box = new THREE.Box3();

export class Physics {
  world!: RAPIER.World;
  events!: RAPIER.EventQueue;
  readonly fixedDt = 1 / 60;
  solids: Solid[] = [];
  info = new Map<number, ColliderInfo>();
  private nextSolidId = 1;
  private ray!: RAPIER.Ray;
  stepCount = 0;

  static async create(): Promise<Physics> {
    await RAPIER.init();
    const p = new Physics();
    p.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    p.world.timestep = p.fixedDt;
    p.events = new RAPIER.EventQueue(true);
    p.ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    return p;
  }

  step() {
    this.world.step(this.events);
    this.stepCount++;
  }

  // ---------------------------------------------------------------- solids

  createSolid(name: string, kind: SolidKind): Solid {
    const s: Solid = {
      id: this.nextSolidId++, name, kind, colliders: [], aabb: new THREE.Box3(), visuals: [], tags: new Set(), meta: {},
    };
    this.solids.push(s);
    return s;
  }

  /**
   * Build a collider from a mesh's own geometry. This is the only way level geometry gets collision:
   * the shape is derived from the vertices (bounding box / hull / triangles) of the model part.
   */
  descFromGeometry(part: PartDesc): RAPIER.ColliderDesc | null {
    const g = part.geometry;
    const m = part.matrix;
    if (part.hint === 'box' || part.hint === 'cylinder') {
      if (!g.boundingBox) g.computeBoundingBox();
      const bb = g.boundingBox!;
      bb.getCenter(_c);
      bb.getSize(_h).multiplyScalar(0.5);
      m.decompose(_p, _q, _s);
      _c.multiply(_s).applyQuaternion(_q).add(_p);
      const hx = Math.max(Math.abs(_h.x * _s.x), 0.005);
      const hy = Math.max(Math.abs(_h.y * _s.y), 0.005);
      const hz = Math.max(Math.abs(_h.z * _s.z), 0.005);
      const desc = part.hint === 'box'
        ? RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        : RAPIER.ColliderDesc.cylinder(hy, Math.max(hx, hz));
      return desc.setTranslation(_c.x, _c.y, _c.z).setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
    }
    const pos = g.getAttribute('position');
    const verts = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      _v.fromBufferAttribute(pos as THREE.BufferAttribute, i).applyMatrix4(m);
      verts[i * 3] = _v.x; verts[i * 3 + 1] = _v.y; verts[i * 3 + 2] = _v.z;
    }
    if (part.hint === 'hull') return RAPIER.ColliderDesc.convexHull(verts);
    let indices: Uint32Array;
    if (g.index) indices = new Uint32Array(g.index.array);
    else {
      indices = new Uint32Array(pos.count);
      for (let i = 0; i < pos.count; i++) indices[i] = i;
    }
    return RAPIER.ColliderDesc.trimesh(verts, indices);
  }

  /** Add a fixed collider for one model part to a solid. */
  addStaticPart(solid: Solid, part: PartDesc, collisionGroups = FILTER.worldCollider): RAPIER.Collider | null {
    const desc = this.descFromGeometry(part);
    if (!desc) {
      console.warn(`[physics] could not build collider for part of ${solid.name}`);
      return null;
    }
    desc.setCollisionGroups(collisionGroups).setFriction(0.9).setRestitution(0.0);
    const col = this.world.createCollider(desc);
    solid.colliders.push(col);
    this.info.set(col.handle, { solid, surface: part.surface, glass: part.glass });
    // Grow the solid's bounds from the part's world-space geometry bounds.
    if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
    _box.copy(part.geometry.boundingBox!).applyMatrix4(part.matrix);
    solid.aabb.union(_box);
    return col;
  }

  removeSolidColliders(solid: Solid) {
    for (const c of solid.colliders) {
      this.info.delete(c.handle);
      this.world.removeCollider(c, false);
    }
    solid.colliders.length = 0;
  }

  // ---------------------------------------------------------------- queries

  castRay(
    origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, filter: number,
    exclude?: RAPIER.Collider | null, excludeBody?: RAPIER.RigidBody | null,
    predicate?: (c: RAPIER.Collider) => boolean,
  ): RayHit | null {
    const r = this.ray;
    r.origin.x = origin.x; r.origin.y = origin.y; r.origin.z = origin.z;
    r.dir.x = dir.x; r.dir.y = dir.y; r.dir.z = dir.z;
    const hit = this.world.castRayAndGetNormal(r, maxDist, true, undefined, filter, exclude ?? undefined, excludeBody ?? undefined, predicate);
    if (!hit) return null;
    const t = hit.timeOfImpact;
    return {
      point: new THREE.Vector3(origin.x + dir.x * t, origin.y + dir.y * t, origin.z + dir.z * t),
      normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
      dist: t,
      collider: hit.collider,
      info: this.info.get(hit.collider.handle),
    };
  }

  /** Distance-only ray (no allocations beyond the wasm hit). Returns maxDist when nothing is hit. */
  rayDist(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number, filter: number, exclude?: RAPIER.Collider | null): number {
    const r = this.ray;
    r.origin.x = ox; r.origin.y = oy; r.origin.z = oz;
    r.dir.x = dx; r.dir.y = dy; r.dir.z = dz;
    const hit = this.world.castRay(r, maxDist, true, undefined, filter, exclude ?? undefined);
    return hit ? hit.timeOfImpact : maxDist;
  }

  /** True when a straight segment between two points is not blocked by level geometry. */
  lineClear(a: THREE.Vector3, b: THREE.Vector3, filter: number = FILTER.sight, excludeBody?: RAPIER.RigidBody | null): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return true;
    if (!excludeBody) return this.rayDist(a.x, a.y, a.z, dx / len, dy / len, dz / len, len, filter) >= len - 1e-3;
    const r = this.ray;
    r.origin.x = a.x; r.origin.y = a.y; r.origin.z = a.z;
    r.dir.x = dx / len; r.dir.y = dy / len; r.dir.z = dz / len;
    return !this.world.castRay(r, len - 1e-3, true, undefined, filter, undefined, excludeBody);
  }

  /** Height of the highest solid surface under (x,z), searching down from `fromY`. */
  groundY(x: number, z: number, fromY = 60, filter: number = FILTER.worldOnly): number {
    const d = this.rayDist(x, fromY, z, 0, -1, 0, fromY + 30, filter);
    return fromY - d;
  }

  surfaceAt(col: RAPIER.Collider | null | undefined): Surface {
    if (!col) return 'concrete';
    return this.info.get(col.handle)?.surface ?? 'concrete';
  }
}
