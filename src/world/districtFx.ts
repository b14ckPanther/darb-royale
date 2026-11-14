import * as THREE from 'three';
import type { BuildingInfo } from './buildings';
import { fxTime } from './brand';

/**
 * Light effects the buildings ask for: beams passing between antennas, radar sweeps, blinking beacons.
 * These are pure light (like the zone wall and tracers), so they are not part of the physical level.
 */
export class DistrictFx {
  private beams: THREE.Mesh | null = null;
  private sweeps: { mesh: THREE.Mesh; speed: number }[] = [];
  private beacons: { sprite: THREE.Sprite; phase: number; size: number }[] = [];

  constructor(scene: THREE.Scene, buildings: BuildingInfo[]) {
    const beams = buildings.flatMap((b) => b.effects.filter((e) => e.kind === 'beam'));
    if (beams.length) {
      const base = new THREE.PlaneGeometry(1, 1);
      const g = new THREE.InstancedBufferGeometry();
      g.index = base.index;
      g.setAttribute('position', base.getAttribute('position'));
      g.setAttribute('uv', base.getAttribute('uv'));
      const a = new Float32Array(beams.length * 3), b = new Float32Array(beams.length * 3), c = new Float32Array(beams.length * 4);
      beams.forEach((e, i) => {
        if (e.kind !== 'beam') return;
        a.set(e.a, i * 3); b.set(e.b, i * 3);
        const col = new THREE.Color(e.color);
        c.set([col.r, col.g, col.b, e.width ?? 0.22], i * 4);
      });
      g.setAttribute('aStart', new THREE.InstancedBufferAttribute(a, 3));
      g.setAttribute('aEnd', new THREE.InstancedBufferAttribute(b, 3));
      g.setAttribute('aColor', new THREE.InstancedBufferAttribute(c, 4));
      g.instanceCount = beams.length;
      const m = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
        uniforms: { uTime: fxTime },
        vertexShader: /* glsl */ `attribute vec3 aStart; attribute vec3 aEnd; attribute vec4 aColor; varying vec2 vUv; varying vec3 vColor; varying float vLen; varying float vSeed;
          void main(){ vUv = uv; vColor = aColor.rgb; vec3 axis = aEnd - aStart; vLen = length(axis); vSeed = fract(aStart.x * 0.137 + aEnd.z * 0.311);
            vec3 p = aStart + axis * uv.x; vec3 side = normalize(cross(axis, cameraPosition - p)); p += side * (uv.y - 0.5) * aColor.a;
            gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
        fragmentShader: /* glsl */ `varying vec2 vUv; varying vec3 vColor; varying float vLen; varying float vSeed; uniform float uTime;
          void main(){ float across = clamp(1.0 - abs(vUv.y - 0.5) * 2.0, 0.0, 1.0);
            // packets of light travelling along the beam, alternating direction per beam
            float dir = vSeed > 0.5 ? 1.0 : -1.0;
            float ph = fract(vUv.x * vLen * 0.08 - dir * uTime * 0.55 + vSeed);
            float packet = smoothstep(0.75, 1.0, ph);
            float a = (pow(across, 3.0) * 0.55 + across * 0.12) * (0.4 + packet * 2.2);
            gl_FragColor = vec4(vColor * a, a); }`,
      });
      this.beams = new THREE.Mesh(g, m);
      this.beams.name = 'fx:district-beams';
      this.beams.frustumCulled = false;
      this.beams.renderOrder = 7;
      scene.add(this.beams);
    }
    for (const bld of buildings) for (const e of bld.effects) {
      if (e.kind === 'sweep') {
        const geo = new THREE.CircleGeometry(e.radius, 20, 0, 0.75);
        geo.rotateX(-Math.PI / 2);
        const mat = new THREE.ShaderMaterial({
          transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
          uniforms: { uColor: { value: new THREE.Color(e.color) } },
          vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
          fragmentShader: /* glsl */ `varying vec2 vUv; uniform vec3 uColor;
            void main(){ vec2 d = vUv - 0.5; float r = length(d) * 2.0; float ang = atan(d.y, d.x) / 0.75; float edge = clamp(ang, 0.0, 1.0);
              float a = (1.0 - r) * pow(edge, 3.0) * 0.5; gl_FragColor = vec4(uColor * a, a); }`,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(e.at[0], e.at[1], e.at[2]);
        mesh.name = 'fx:radar-sweep';
        mesh.renderOrder = 7;
        scene.add(mesh);
        this.sweeps.push({ mesh, speed: e.speed ?? 1.1 });
      } else if (e.kind === 'beacon') {
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTexture(), color: e.color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
        sprite.position.set(e.at[0], e.at[1], e.at[2]);
        sprite.name = 'fx:beacon';
        scene.add(sprite);
        this.beacons.push({ sprite, phase: Math.random() * 6, size: e.size ?? 1.6 });
      }
    }
  }

  update(dt: number) {
    fxTime.value += dt;
    const t = fxTime.value;
    for (const s of this.sweeps) s.mesh.rotation.y = -t * s.speed;
    for (const b of this.beacons) {
      const k = 0.35 + 0.65 * Math.pow(Math.max(0, Math.sin(t * 2.2 + b.phase)), 6);
      b.sprite.scale.setScalar(b.size * (0.6 + k * 0.6));
      (b.sprite.material as THREE.SpriteMaterial).opacity = k;
    }
  }
}

let _dot: THREE.Texture | null = null;
function dotTexture(): THREE.Texture {
  if (_dot) return _dot;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.25, 'rgba(255,255,255,0.7)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  _dot = new THREE.CanvasTexture(c);
  _dot.colorSpace = THREE.SRGBColorSpace;
  return _dot;
}
