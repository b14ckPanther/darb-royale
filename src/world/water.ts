import * as THREE from 'three';
import { WORLD } from '../config/tuning';

const VERT = /* glsl */ `
varying vec3 vWorld;
#include <fog_pars_vertex>
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */ `
precision highp float;
varying vec3 vWorld;
uniform float uTime;
uniform vec3 uCam;
uniform vec3 uMoonDir;
uniform vec3 uGlowPos[6];
#include <fog_pars_fragment>
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float waves(vec2 p) {
  float t = uTime;
  float h = 0.0;
  h += noise(p * 0.18 + vec2(t * 0.22, t * 0.11)) * 0.55;
  h += noise(p * 0.47 + vec2(-t * 0.31, t * 0.27)) * 0.28;
  h += noise(p * 1.3 + vec2(t * 0.6, -t * 0.45)) * 0.12;
  h += noise(p * 3.1 + vec2(-t * 0.9, t * 0.8)) * 0.05;
  return h;
}
void main() {
  vec2 p = vWorld.xz;
  float e = 0.35;
  float h0 = waves(p);
  vec3 n = normalize(vec3(h0 - waves(p + vec2(e, 0.0)), 0.22, h0 - waves(p + vec2(0.0, e))));
  vec3 v = normalize(uCam - vWorld);
  float fres = pow(1.0 - max(dot(n, v), 0.0), 4.0);
  vec3 deep = vec3(0.004, 0.028, 0.022);
  vec3 skyRefl = mix(vec3(0.02, 0.085, 0.065), vec3(0.06, 0.16, 0.12), fres);
  vec3 col = mix(deep, skyRefl, 0.25 + 0.75 * fres);
  // moon glitter
  vec3 r = reflect(-v, n);
  col += vec3(0.55, 0.95, 0.78) * pow(max(dot(r, normalize(uMoonDir)), 0.0), 260.0) * 2.2;
  col += vec3(0.25, 0.5, 0.4) * pow(max(dot(r, normalize(uMoonDir)), 0.0), 24.0) * 0.08;
  // long gold reflections of the waterfront lights
  for (int i = 0; i < 6; i++) {
    vec3 L = uGlowPos[i] - vWorld;
    float dist = length(L);
    vec3 l = L / max(dist, 0.001);
    float spec = pow(max(dot(r, l), 0.0), 38.0);
    col += vec3(1.0, 0.72, 0.30) * spec * 26.0 / (1.0 + dist * dist * 0.012);
  }
  // foam flecks
  float foam = smoothstep(0.83, 0.9, noise(p * 0.9 + uTime * 0.15) * (0.6 + h0));
  col += vec3(0.08, 0.14, 0.11) * foam;
  gl_FragColor = vec4(col, 0.93);
  #include <fog_fragment>
}`;

export class Water {
  mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  constructor(scene: THREE.Scene, moonDir: THREE.Vector3) {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uMoonDir: { value: moonDir.clone() },
        uGlowPos: { value: Array.from({ length: 6 }, () => new THREE.Vector3(0, -1000, 0)) },
      }]),
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600, 1, 1), this.mat);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.y = WORLD.waterLevel;
    this.mesh.name = 'water';
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
  }
  setGlows(points: THREE.Vector3[]) {
    const arr = this.mat.uniforms.uGlowPos.value as THREE.Vector3[];
    for (let i = 0; i < arr.length; i++) arr[i].copy(points[i] ?? new THREE.Vector3(0, -1000, 0));
  }
  update(dt: number, cam: THREE.Vector3) {
    this.mat.uniforms.uTime.value += dt;
    this.mat.uniforms.uCam.value.copy(cam);
  }
}
