import * as THREE from 'three';
import { Rng, lerp, clamp } from '../core/math';

export interface ZoneStage {
  hold: number;
  shrink: number;
  radius: number;
  dps: number;
}

export const ZONE_STAGES: ZoneStage[] = [
  { hold: 50, shrink: 40, radius: 118, dps: 1.2 },
  { hold: 38, shrink: 34, radius: 74, dps: 2.2 },
  { hold: 32, shrink: 30, radius: 42, dps: 4 },
  { hold: 26, shrink: 25, radius: 20, dps: 7 },
  { hold: 18, shrink: 26, radius: 0.5, dps: 12 },
];

const WALL_VERT = /* glsl */ `
varying vec3 vWorld; varying vec2 vUv;
void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`;

const WALL_FRAG = /* glsl */ `
precision highp float;
varying vec3 vWorld; varying vec2 vUv;
uniform float uTime; uniform float uRadius; uniform vec3 uCam; uniform float uPulse;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
void main(){
  float arc = vUv.x * 6.2831853 * uRadius;     // metres along the wall
  float h = vWorld.y;
  // rising curtains of light
  float curtain = noise(vec2(arc * 0.22, h * 0.07 - uTime * 0.55)) * 0.6 + noise(vec2(arc * 0.9, h * 0.25 - uTime * 1.3)) * 0.4;
  // fine vertical filaments
  float fil = pow(noise(vec2(arc * 3.2, uTime * 0.4)), 3.0);
  // lattice lines so the wall has scale up close
  float gx = abs(fract(arc / 4.0) - 0.5), gy = abs(fract((h - uTime * 1.5) / 4.0) - 0.5);
  float grid = smoothstep(0.47, 0.5, max(gx, gy));
  float base = exp(-max(h, 0.0) * 0.045);       // strongest near the ground
  float foot = exp(-max(h, 0.0) * 2.2);         // hot band where it meets the ground
  float dist = distance(uCam, vWorld);
  float near = smoothstep(120.0, 6.0, dist);
  float a = (0.10 + curtain * 0.34 + fil * 0.3 + grid * 0.22 * near) * base + foot * 0.38;
  a *= 0.55 + 0.45 * near + uPulse * 0.5;
  a *= smoothstep(64.0, 30.0, h);
  vec3 col = mix(vec3(1.0, 0.62, 0.16), vec3(1.0, 0.9, 0.62), curtain * 0.7 + foot);
  gl_FragColor = vec4(col * a * 1.7, a);
}`;

/** The shrinking safe zone: a circle on the ground bounded by a wall of gold light. */
export class Zone {
  center = new THREE.Vector3();
  nextCenter = new THREE.Vector3();
  private fromCenter = new THREE.Vector3();
  radius = 190;
  nextRadius = 190;
  private fromRadius = 190;
  stage = 0;
  readonly stageCount = ZONE_STAGES.length;
  state: 'hold' | 'shrink' | 'done' = 'hold';
  timer = 0;
  dps = 0;
  target = new THREE.Vector3();
  targetBuilding = 0;
  mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private groundRing: THREE.Mesh;
  pulse = 0;
  /** Fired when a stage begins closing / finishes. */
  onEvent: ((type: 'warning' | 'shrink' | 'stable' | 'final', stage: number) => void) | null = null;
  private warned = false;

  constructor(scene: THREE.Scene) {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: WALL_VERT, fragmentShader: WALL_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uTime: { value: 0 }, uRadius: { value: 100 }, uCam: { value: new THREE.Vector3() }, uPulse: { value: 0 } },
    });
    const geo = new THREE.CylinderGeometry(1, 1, 64, 160, 1, true);
    geo.translate(0, 28, 0);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.name = 'fx:zone-wall';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
    this.mesh.visible = false;
    const ringGeo = new THREE.RingGeometry(0.992, 1.0, 160, 1);
    ringGeo.rotateX(-Math.PI / 2);
    this.groundRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc45e).multiplyScalar(3), transparent: true, opacity: 0.9, depthWrite: false, fog: false, toneMapped: false, side: THREE.DoubleSide }));
    this.groundRing.name = 'fx:zone-ring';
    this.groundRing.visible = false;
    this.groundRing.renderOrder = 9;
    scene.add(this.mesh, this.groundRing);
  }

  /** Start a match: full-island circle that will close on `target`. */
  begin(target: THREE.Vector3, buildingIndex: number, rng: Rng) {
    this.target.copy(target);
    this.targetBuilding = buildingIndex;
    this.center.set(0, 0, -14);
    this.radius = 196;
    this.stage = 0;
    this.state = 'hold';
    this.mesh.visible = true;
    this.groundRing.visible = true;
    this.plan(rng);
  }

  private rngRef: Rng | null = null;

  private plan(rng: Rng) {
    this.rngRef = rng;
    const st = ZONE_STAGES[this.stage];
    this.timer = st.hold;
    this.dps = this.stage === 0 ? 0.6 : ZONE_STAGES[this.stage - 1].dps;
    this.nextRadius = st.radius;
    // drift towards the target building, always staying inside the current circle
    const a = rng.next() * Math.PI * 2;
    const off = this.stage >= ZONE_STAGES.length - 2 ? 0 : rng.range(0.1, 0.45) * st.radius;
    this.nextCenter.set(this.target.x + Math.cos(a) * off, 0, this.target.z + Math.sin(a) * off);
    const maxShift = Math.max(0, this.radius - st.radius);
    const dx = this.nextCenter.x - this.center.x, dz = this.nextCenter.z - this.center.z;
    const d = Math.hypot(dx, dz);
    if (d > maxShift && d > 0) {
      this.nextCenter.set(this.center.x + (dx / d) * maxShift, 0, this.center.z + (dz / d) * maxShift);
    }
    this.warned = false;
  }

  update(dt: number, camPos: THREE.Vector3) {
    this.mat.uniforms.uTime.value += dt;
    this.mat.uniforms.uCam.value.copy(camPos);
    this.pulse = Math.max(0, this.pulse - dt * 0.8);
    this.mat.uniforms.uPulse.value = this.pulse;
    if (this.state !== 'done' && this.mesh.visible) {
      this.timer -= dt;
      if (this.state === 'hold') {
        if (!this.warned && this.timer <= 10) { this.warned = true; this.onEvent?.('warning', this.stage); }
        if (this.timer <= 0) {
          const st = ZONE_STAGES[this.stage];
          this.state = 'shrink';
          this.timer = st.shrink;
          this.fromRadius = this.radius;
          this.fromCenter.copy(this.center);
          this.dps = st.dps;
          this.pulse = 1;
          this.onEvent?.(this.stage === ZONE_STAGES.length - 1 ? 'final' : 'shrink', this.stage);
        }
      } else {
        const st = ZONE_STAGES[this.stage];
        const t = clamp(1 - this.timer / st.shrink, 0, 1);
        this.radius = lerp(this.fromRadius, this.nextRadius, t);
        this.center.lerpVectors(this.fromCenter, this.nextCenter, t);
        if (this.timer <= 0) {
          this.radius = this.nextRadius;
          this.center.copy(this.nextCenter);
          this.stage++;
          if (this.stage >= ZONE_STAGES.length) {
            this.state = 'done';
            this.timer = 0;
          } else {
            this.state = 'hold';
            this.onEvent?.('stable', this.stage);
            this.plan(this.rngRef!);
          }
        }
      }
    }
    const r = Math.max(0.5, this.radius);
    this.mesh.position.set(this.center.x, -4, this.center.z);
    this.mesh.scale.set(r, 1, r);
    this.mat.uniforms.uRadius.value = r;
    this.groundRing.position.set(this.center.x, 0.2, this.center.z);
    this.groundRing.scale.set(r, 1, r);
  }

  /** Signed distance to the wall: positive inside the safe zone. */
  edgeDist(x: number, z: number) {
    return this.radius - Math.hypot(x - this.center.x, z - this.center.z);
  }
  outside(pos: THREE.Vector3) {
    return this.mesh.visible && this.edgeDist(pos.x, pos.z) < 0;
  }
  /** Will this point still be safe after the current/next shrink? */
  safeNext(x: number, z: number, margin = 0) {
    return Math.hypot(x - this.nextCenter.x, z - this.nextCenter.z) < this.nextRadius - margin;
  }
  /** 0..1 progress of the whole match (drives music intensity). */
  progress() {
    if (!this.mesh.visible) return 0;
    const per = 1 / ZONE_STAGES.length;
    const st = ZONE_STAGES[Math.min(this.stage, ZONE_STAGES.length - 1)];
    const within = this.state === 'done' ? 1 : this.state === 'hold' ? (1 - this.timer / st.hold) * 0.4 : 0.4 + (1 - this.timer / st.shrink) * 0.6;
    return clamp((Math.min(this.stage, ZONE_STAGES.length) + (this.state === 'done' ? 0 : within)) * per, 0, 1);
  }
  hide() {
    this.mesh.visible = false;
    this.groundRing.visible = false;
  }
}
