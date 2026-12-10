import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, BloomEffect, Effect, BlendFunction } from 'postprocessing';
import { setMaxAnisotropy } from '../world/materials';

const GRADE_FRAG = /* glsl */ `
uniform float uExposure;
uniform float uDamage;
uniform float uZone;
uniform float uHeal;
uniform float uTime;
uniform float uGrain;
uniform float uVignette;
uniform float uScope;
uniform float uAspect;
uniform float uFade;
uniform float uDesat;

vec3 acesFilm(vec3 x) {
  // Narkowicz ACES fit
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
float gHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = inputColor.rgb * uExposure;
  // gentle pre-tonemap lift keeps night shadows readable without flattening
  c = acesFilm(c);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // split tone: green shadows, gold highlights
  vec3 shadowTint = vec3(0.88, 1.03, 0.98);
  vec3 highTint = vec3(1.1, 1.0, 0.86);
  c *= mix(shadowTint, highTint, smoothstep(0.05, 0.75, l));
  // filmic contrast + saturation
  c = mix(vec3(l), c, 1.12 - uDesat);
  c = pow(c, vec3(1.06));
  vec2 q = uv - 0.5;
  float r2 = dot(q, q);
  // vignette
  c *= mix(1.0, smoothstep(0.85, 0.15, r2 * 1.9), uVignette);
  // outside-zone: gold heat creeping from the edges
  float edge = smoothstep(0.08, 0.5, r2);
  c = mix(c, c * vec3(1.25, 0.95, 0.5) + vec3(0.22, 0.13, 0.02) * edge, uZone * (0.35 + 0.65 * edge));
  // damage: warm-red pulse on the borders
  c += vec3(0.75, 0.16, 0.05) * edge * uDamage;
  // heal: soft mint bloom on the borders
  c += vec3(0.12, 0.5, 0.32) * edge * uHeal * 0.6;
  // sniper scope mask
  if (uScope > 0.001) {
    vec2 sq = q; sq.x *= uAspect;
    float d = length(sq);
    float mask = smoothstep(0.42, 0.435, d);
    float ring = smoothstep(0.405, 0.42, d) * (1.0 - mask);
    c = mix(c, vec3(0.0), mask * uScope);
    c = mix(c, c * 0.25 + vec3(0.25, 0.18, 0.05), ring * uScope);
    c *= 1.0 - 0.25 * uScope * smoothstep(0.2, 0.42, d);
  }
  // grain
  c += (gHash(uv * vec2(1920.0, 1080.0) + uTime * 60.0) - 0.5) * uGrain;
  c *= uFade;
  outputColor = vec4(max(c, 0.0), inputColor.a);
}`;

class GradeEffect extends Effect {
  constructor() {
    super('GradeEffect', GRADE_FRAG, {
      blendFunction: BlendFunction.SET,
      uniforms: new Map<string, THREE.Uniform>([
        ['uExposure', new THREE.Uniform(1.0)],
        ['uDamage', new THREE.Uniform(0)],
        ['uZone', new THREE.Uniform(0)],
        ['uHeal', new THREE.Uniform(0)],
        ['uTime', new THREE.Uniform(0)],
        ['uGrain', new THREE.Uniform(0.014)],
        ['uVignette', new THREE.Uniform(0.85)],
        ['uScope', new THREE.Uniform(0)],
        ['uAspect', new THREE.Uniform(1.6)],
        ['uFade', new THREE.Uniform(1)],
        ['uDesat', new THREE.Uniform(0)],
      ]),
    });
  }
  u(name: string) {
    return this.uniforms.get(name)!;
  }
}

export interface Quality {
  name: 'low' | 'medium' | 'high';
  dprMax: number;
  msaa: number;
  shadowSize: number;
  bloom: boolean;
  lights: number;
}

export const QUALITIES: Record<string, Quality> = {
  low: { name: 'low', dprMax: 1, msaa: 0, shadowSize: 1024, bloom: true, lights: 5 },
  medium: { name: 'medium', dprMax: 1.25, msaa: 2, shadowSize: 2048, bloom: true, lights: 7 },
  high: { name: 'high', dprMax: 1.5, msaa: 4, shadowSize: 2048, bloom: true, lights: 9 },
};

export class Engine {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  composer: EffectComposer;
  bloom: BloomEffect;
  grade: GradeEffect;
  quality: Quality;
  /** Dynamic resolution scale applied on top of the DPR cap. */
  resScale = 1;
  autoRes = true;
  private frameTimes: number[] = [];
  private resCooldown = 0;
  fps = 60;
  frameMs = 16.7;
  time = 0;
  frame = 0;
  info = { calls: 0, triangles: 0, geometries: 0, textures: 0, programs: 0 };

  constructor(public canvas: HTMLCanvasElement, quality: Quality) {
    this.quality = quality;
    const r = (this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: true, alpha: false,
    }));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.info.autoReset = false;
    setMaxAnisotropy(r.capabilities.getMaxAnisotropy());
    this.camera = new THREE.PerspectiveCamera(68, 1, 0.08, 900);
    this.scene.add(this.camera);

    this.composer = new EffectComposer(r, { frameBufferType: THREE.HalfFloatType, multisampling: quality.msaa });
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new BloomEffect({
      mipmapBlur: true, luminanceThreshold: 1.0, luminanceSmoothing: 0.25, intensity: 0.85, radius: 0.78, levels: 7,
    });
    this.grade = new GradeEffect();
    this.composer.addPass(new EffectPass(this.camera, this.bloom, this.grade));
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  setQuality(q: Quality) {
    this.quality = q;
    this.composer.multisampling = q.msaa;
    this.resize();
  }

  resize() {
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, this.quality.dprMax) * this.resScale;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.grade.u('uAspect').value = w / h;
  }

  /** Keep 60 fps by trading resolution when the GPU is the bottleneck. */
  private adapt(dtMs: number) {
    const ft = this.frameTimes;
    ft.push(dtMs);
    if (ft.length > 45) ft.shift();
    if (!this.autoRes || ft.length < 45) return;
    this.resCooldown -= dtMs;
    if (this.resCooldown > 0) return;
    const sorted = [...ft].sort((a, b) => a - b);
    const p80 = sorted[Math.floor(sorted.length * 0.8)];
    let next = this.resScale;
    if (p80 > 18.5) next = Math.max(0.6, this.resScale - (p80 > 24 ? 0.12 : 0.06));
    else if (p80 < 15.2 && this.resScale < 1) next = Math.min(1, this.resScale + 0.04);
    if (next !== this.resScale) {
      this.resScale = next;
      this.resize();
      this.resCooldown = 900;
      ft.length = 0;
    }
  }

  render(dt: number) {
    this.time += dt;
    this.frame++;
    this.frameMs = this.frameMs * 0.9 + dt * 1000 * 0.1;
    this.fps = 1000 / Math.max(this.frameMs, 0.001);
    this.adapt(dt * 1000);
    this.grade.u('uTime').value = this.time % 1000;
    const info = this.renderer.info;
    info.reset();
    this.composer.render(dt);
    this.info.calls = info.render.calls;
    this.info.triangles = info.render.triangles;
    this.info.geometries = info.memory.geometries;
    this.info.textures = info.memory.textures;
    this.info.programs = info.programs?.length ?? 0;
  }
}
