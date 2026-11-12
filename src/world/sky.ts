import * as THREE from 'three';
import { PAL } from './materials';

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const SKY_FRAG = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform float uTime;
uniform vec3 uMoonDir;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  // night gradient: near-black green zenith, teal haze low, warm gold city glow at the horizon
  vec3 zenith = vec3(0.004, 0.016, 0.012);
  vec3 mid = vec3(0.012, 0.055, 0.042);
  vec3 horizon = vec3(0.03, 0.12, 0.105);
  vec3 col = mix(mid, zenith, smoothstep(0.05, 0.75, h));
  col = mix(horizon, col, smoothstep(-0.02, 0.28, h));
  float glow = exp(-abs(h) * 9.0);
  col += vec3(0.085, 0.07, 0.03) * glow * (0.55 + 0.45 * fbm(vec2(atan(d.z, d.x) * 3.0, 1.0)));
  // stars
  if (h > 0.0) {
    vec3 sp = d * 220.0;
    vec3 cell = floor(sp);
    float s = hash3(cell);
    float tw = 0.75 + 0.25 * sin(uTime * (1.0 + s * 3.0) + s * 40.0);
    float star = step(0.9965, s) * smoothstep(0.55, 0.0, length(fract(sp) - 0.5)) * tw;
    col += vec3(0.75, 0.95, 0.85) * star * smoothstep(0.02, 0.3, h) * 1.6;
  }
  // moon with halo
  float md = max(dot(d, normalize(uMoonDir)), 0.0);
  float disc = smoothstep(0.9993, 0.9996, md);
  col += vec3(0.62, 0.95, 0.80) * (pow(md, 900.0) * 0.5 + pow(md, 60.0) * 0.12 + pow(md, 8.0) * 0.035);
  col += vec3(1.3, 1.5, 1.35) * disc;
  // aurora-like veils in green with gold fringes
  if (h > 0.02) {
    vec2 ap = d.xz / (h + 0.25);
    float band = fbm(vec2(ap.x * 1.3 + uTime * 0.012, ap.y * 0.5 - uTime * 0.02));
    float veil = smoothstep(0.52, 0.86, band) * smoothstep(0.02, 0.35, h) * smoothstep(1.0, 0.45, h);
    float streak = 0.6 + 0.4 * noise(vec2(ap.x * 22.0, uTime * 0.2));
    col += mix(vec3(0.03, 0.26, 0.15), vec3(0.32, 0.22, 0.05), smoothstep(0.7, 0.95, band)) * veil * streak * 0.9;
  }
  // clouds lit by the moon
  if (h > -0.02) {
    vec2 cp = d.xz / (h + 0.35) * 1.4 + uTime * 0.004;
    float c = smoothstep(0.5, 0.82, fbm(cp));
    vec3 ccol = mix(vec3(0.012, 0.034, 0.027), vec3(0.09, 0.19, 0.15), pow(md, 3.0));
    col = mix(col, ccol + vec3(0.12, 0.08, 0.02) * glow, c * smoothstep(-0.02, 0.2, h) * 0.75);
  }
  gl_FragColor = vec4(col * 0.55, 1.0);
}`;

/** Night sky dome + moon light + environment map for reflections. */
export class Sky {
  mesh: THREE.Mesh;
  moon: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  moonDir = new THREE.Vector3(-0.42, 0.62, -0.66).normalize();
  private mat: THREE.ShaderMaterial;
  private shadowExtent = 46;

  constructor(private scene: THREE.Scene, private renderer: THREE.WebGLRenderer, shadowSize: number) {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
      uniforms: { uTime: { value: 0 }, uMoonDir: { value: this.moonDir } },
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), this.mat);
    this.mesh.scale.setScalar(600);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mesh.name = 'sky';
    scene.add(this.mesh);
    scene.fog = new THREE.FogExp2(0x0a2219, 0.0062);
    scene.background = new THREE.Color(0x030a07);

    this.hemi = new THREE.HemisphereLight(0x6a8f8a, 0x161d1a, 0.46);
    scene.add(this.hemi);

    const moon = (this.moon = new THREE.DirectionalLight(0xc8e6de, 1.2));
    moon.castShadow = true;
    moon.shadow.mapSize.set(shadowSize, shadowSize);
    const c = moon.shadow.camera;
    c.left = -this.shadowExtent; c.right = this.shadowExtent; c.top = this.shadowExtent; c.bottom = -this.shadowExtent;
    c.near = 1; c.far = 260;
    moon.shadow.bias = -0.0004;
    moon.shadow.normalBias = 0.045;
    moon.shadow.radius = 2.2;
    scene.add(moon, moon.target);
    this.bakeEnvironment();
  }

  /** Render the sky into a PMREM environment so metal, glass and wet streets reflect the night. */
  bakeEnvironment() {
    const envScene = new THREE.Scene();
    const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), this.mat);
    envScene.add(dome);
    // warm ground bounce + a few gold "city" emitters so reflections carry the palette
    const ground = new THREE.Mesh(new THREE.CircleGeometry(60, 24), new THREE.MeshBasicMaterial({ color: 0x0a1711 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -6;
    envScene.add(ground);
    const gold = new THREE.MeshBasicMaterial({ color: new THREE.Color(PAL.gold).multiplyScalar(2.2) });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + 0.3;
      const m = new THREE.Mesh(new THREE.BoxGeometry(5, 1.4, 0.4), gold);
      m.position.set(Math.cos(a) * 34, 1.5 + (i % 3) * 2.4, Math.sin(a) * 34);
      m.lookAt(0, 2, 0);
      envScene.add(m);
    }
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const rt = pmrem.fromScene(envScene, 0.02, 1, 200);
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = 0.75;
    pmrem.dispose();
    ground.geometry.dispose();
  }

  setShadowSize(size: number) {
    if (this.moon.shadow.mapSize.x === size) return;
    this.moon.shadow.mapSize.set(size, size);
    this.moon.shadow.map?.dispose();
    this.moon.shadow.map = null;
  }

  /** Keep the shadow frustum centred on the player, snapped to texels to stop shimmering. */
  update(dt: number, focus: THREE.Vector3, camPos: THREE.Vector3) {
    this.mat.uniforms.uTime.value += dt;
    this.mesh.position.copy(camPos);
    const texel = (this.shadowExtent * 2) / this.moon.shadow.mapSize.x;
    const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
    this.moon.target.position.set(fx, 0, fz);
    this.moon.position.set(fx, 0, fz).addScaledVector(this.moonDir, 120);
    this.moon.target.updateMatrixWorld();
  }
}
