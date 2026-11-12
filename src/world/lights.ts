import * as THREE from 'three';
import type { LightSite } from './kit';

interface Slot {
  light: THREE.PointLight;
  site: LightSite | null;
  fade: number;
  target: number;
}

function radialTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.14)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * The district has hundreds of light fixtures; forward rendering can afford only a handful of real lights.
 * A small pool of point lights follows the camera to the nearest fixtures (with fades so swaps are invisible),
 * and every street fixture also gets a cheap additive ground pool + glow sprite so distant lamps still read as lit.
 */
export class LightPool {
  private slots: Slot[] = [];
  private timer = 0;
  private sites: LightSite[];
  pools: THREE.InstancedMesh | null = null;
  glows: THREE.InstancedMesh | null = null;
  cones: THREE.InstancedMesh | null = null;
  /** Global multiplier (menus / fades). */
  gain = 1;

  constructor(private scene: THREE.Scene, sites: LightSite[], count: number) {
    this.sites = sites;
    for (let i = 0; i < count; i++) {
      const light = new THREE.PointLight(0xffc46a, 0, 18, 1.7);
      light.castShadow = false;
      scene.add(light);
      this.slots.push({ light, site: null, fade: 0, target: 0 });
    }
    this.buildFakes();
  }

  private buildFakes() {
    const street = this.sites.filter((s) => s.kind === 'street');
    const tex = radialTexture();
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const col = new THREE.Color();
    if (street.length) {
      // ground light pools
      const poolMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: true, opacity: 0.3, toneMapped: false });
      const pg = new THREE.PlaneGeometry(1, 1);
      pg.rotateX(-Math.PI / 2);
      const pools = (this.pools = new THREE.InstancedMesh(pg, poolMat, street.length));
      pools.name = 'fx:light-pools';
      pools.renderOrder = 3;
      // volumetric cones under each lamp
      const cg = new THREE.ConeGeometry(1, 1, 20, 1, true);
      cg.translate(0, -0.5, 0);
      const coneMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
        uniforms: { uColor: { value: new THREE.Color(0xffc46a) } },
        vertexShader: /* glsl */ `varying float vH; varying vec3 vN; varying vec3 vV;
          void main(){ vH = -position.y; vec4 wp = modelMatrix * instanceMatrix * vec4(position,1.0);
            vN = normalize(mat3(modelMatrix * instanceMatrix) * normal); vV = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp; }`,
        fragmentShader: /* glsl */ `varying float vH; varying vec3 vN; varying vec3 vV; uniform vec3 uColor;
          void main(){ float rim = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
            float f = clamp(1.0 - vH, 0.0, 1.0); float a = rim * f * f * 0.11; gl_FragColor = vec4(uColor * a, a); }`,
      });
      const cones = (this.cones = new THREE.InstancedMesh(cg, coneMat, street.length));
      cones.name = 'fx:light-cones';
      cones.renderOrder = 4;
      street.forEach((site, i) => {
        const h = Math.max(1, site.pos.y - 0.02);
        m.compose(p.set(site.pos.x, site.pos.y - h + 0.035, site.pos.z), q.identity(), s.set(h * 2.6, 1, h * 2.6));
        pools.setMatrixAt(i, m);
        pools.setColorAt(i, col.set(site.color));
        m.compose(p.copy(site.pos), q.identity(), s.set(h * 0.62, h, h * 0.62));
        cones.setMatrixAt(i, m);
      });
      pools.instanceMatrix.needsUpdate = true;
      cones.instanceMatrix.needsUpdate = true;
      pools.frustumCulled = false;
      cones.frustumCulled = false;
      this.scene.add(pools, cones);
    }
  }

  /** Change how many real lights are active (quality setting). Unused slots stay in the scene at zero intensity. */
  setCount(n: number) {
    while (this.slots.length < n) {
      const light = new THREE.PointLight(0xffc46a, 0, 18, 1.7);
      this.scene.add(light);
      this.slots.push({ light, site: null, fade: 0, target: 0 });
    }
    this.active = n;
    for (let i = n; i < this.slots.length; i++) this.slots[i].target = 0;
  }
  private active = 0;

  update(dt: number, cam: THREE.Vector3, forward: THREE.Vector3) {
    if (!this.active) this.active = this.slots.length;
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.12;
      this.reassign(cam, forward);
    }
    for (const sl of this.slots) {
      sl.fade += Math.sign(sl.target - sl.fade) * Math.min(Math.abs(sl.target - sl.fade), dt * 3.2);
      if (sl.site) {
        sl.light.intensity = sl.site.intensity * 58 * sl.fade * this.gain;
        if (sl.fade <= 0 && sl.target === 0) { sl.site = null; sl.light.intensity = 0; }
      }
    }
  }

  private scored: { site: LightSite; score: number }[] = [];

  private reassign(cam: THREE.Vector3, forward: THREE.Vector3) {
    const list = this.scored;
    list.length = 0;
    for (const site of this.sites) {
      const dx = site.pos.x - cam.x, dy = site.pos.y - cam.y, dz = site.pos.z - cam.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > 70) continue;
      // lights ahead of the camera matter more than ones behind it
      const ahead = (dx * forward.x + dy * forward.y + dz * forward.z) / Math.max(d, 0.001);
      let score = d * (ahead > -0.2 ? 1 : 1.9) - site.range * 0.35;
      if (site.kind === 'interior') score -= d < 14 ? 6 : 0;
      list.push({ site, score });
    }
    list.sort((a, b) => a.score - b.score);
    const want = new Set<LightSite>();
    for (let i = 0; i < Math.min(this.active, list.length); i++) want.add(list[i].site);
    // keep currently lit sites that are still wanted; fade the rest
    for (const sl of this.slots) {
      if (sl.site && want.has(sl.site)) { sl.target = 1; want.delete(sl.site); }
      else if (sl.site) sl.target = 0;
    }
    for (const site of want) {
      const free = this.slots.slice(0, this.active).find((sl) => !sl.site);
      if (!free) break;
      free.site = site;
      free.fade = 0;
      free.target = 1;
      free.light.position.copy(site.pos);
      free.light.color.set(site.color);
      free.light.distance = site.range;
    }
  }
}
