import * as THREE from 'three';

const COUNT = 3400;
const BOX = new THREE.Vector3(34, 22, 34);

/** Night rain: GPU-animated streaks in a volume that follows the camera, plus drifting ground mist. */
export class Weather {
  rain: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private mist: THREE.Points;
  private mistMat: THREE.ShaderMaterial;
  amount = 0.55;

  constructor(scene: THREE.Scene) {
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    g.setAttribute('uv', quad.getAttribute('uv'));
    const seed = new Float32Array(COUNT * 4);
    for (let i = 0; i < COUNT * 4; i++) seed[i] = Math.random();
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    g.instanceCount = COUNT;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uBox: { value: BOX }, uAmount: { value: 1 }, uWind: { value: new THREE.Vector2(0.16, 0.07) } },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; uniform float uTime; uniform vec3 uBox; uniform vec2 uWind; uniform float uAmount;
        varying float vA; varying vec2 vUv;
        void main() {
          vUv = uv;
          float speed = 17.0 + aSeed.w * 9.0;
          vec3 p = aSeed.xyz * uBox;
          p.y = mod(p.y - uTime * speed, uBox.y);
          p.xz += uWind * (uBox.y - p.y) * 1.0;
          // wrap the volume around the camera
          p.xz = mod(p.xz - cameraPosition.xz + uBox.xz * 0.5, uBox.xz) - uBox.xz * 0.5 + cameraPosition.xz;
          p.y += cameraPosition.y - uBox.y * 0.38;
          vec3 dir = normalize(vec3(uWind.x, -1.0, uWind.y));
          vec3 toCam = normalize(cameraPosition - p);
          vec3 side = normalize(cross(dir, toCam));
          float len = 0.32 + aSeed.w * 0.3;
          p += dir * (uv.y - 0.5) * len + side * (uv.x - 0.5) * 0.009;
          float d = distance(p, cameraPosition);
          // only a fraction of the streaks show when the rain is light
          vA = step(aSeed.z * 0.999, uAmount) * smoothstep(2.5, 7.0, d) * smoothstep(19.0, 10.0, d);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA; varying vec2 vUv;
        void main() {
          float a = vA * clamp(1.0 - abs(vUv.x - 0.5) * 2.0, 0.0, 1.0) * sin(clamp(vUv.y, 0.0, 1.0) * 3.14159) * 0.2;
          gl_FragColor = vec4(vec3(0.62, 0.86, 0.78) * 1.2, a);
        }`,
    });
    this.rain = new THREE.Mesh(g, this.mat);
    this.rain.frustumCulled = false;
    this.rain.name = 'fx:rain';
    this.rain.renderOrder = 10;
    scene.add(this.rain);

    // low mist wisps hugging the streets
    const N = 220;
    const mg = new THREE.BufferGeometry();
    const mp = new Float32Array(N * 3), ms = new Float32Array(N);
    for (let i = 0; i < N; i++) { mp[i * 3] = Math.random(); mp[i * 3 + 1] = Math.random(); mp[i * 3 + 2] = Math.random(); ms[i] = Math.random(); }
    mg.setAttribute('position', new THREE.BufferAttribute(mp, 3));
    mg.setAttribute('aSeed', new THREE.BufferAttribute(ms, 1));
    this.mistMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uAmount: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute float aSeed; uniform float uTime; uniform float uScale; varying float vA;
        void main() {
          vec3 box = vec3(90.0, 2.2, 90.0);
          vec3 p = position * box;
          p.x += uTime * (0.5 + aSeed * 0.7);
          p.z += sin(uTime * 0.2 + aSeed * 6.28) * 2.0;
          p.xz = mod(p.xz - cameraPosition.xz + box.xz * 0.5, box.xz) - box.xz * 0.5 + cameraPosition.xz;
          p.y = 0.3 + position.y * box.y;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float d = -mv.z;
          vA = smoothstep(5.0, 16.0, d) * smoothstep(46.0, 26.0, d) * (0.5 + 0.5 * sin(uTime * 0.3 + aSeed * 20.0));
          gl_PointSize = (9.0 + aSeed * 9.0) * uScale / max(d, 1.0) * 0.02;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA; uniform float uAmount;
        void main() { float r = length(gl_PointCoord - 0.5) * 2.0; float a = clamp(1.0 - r, 0.0, 1.0); a = a * a * vA * 0.05 * uAmount;
          gl_FragColor = vec4(vec3(0.45, 0.8, 0.66) * a, a); }`,
    });
    this.mist = new THREE.Points(mg, this.mistMat);
    this.mist.frustumCulled = false;
    this.mist.name = 'fx:mist';
    this.mist.renderOrder = 3;
    scene.add(this.mist);
  }

  setViewport(h: number) {
    this.mistMat.uniforms.uScale.value = h;
  }

  /** `shelter` 0..1 = how far indoors the camera is (rain fades out under a roof). */
  update(dt: number, shelter: number) {
    this.mat.uniforms.uTime.value += dt;
    this.mistMat.uniforms.uTime.value += dt;
    this.mat.uniforms.uAmount.value = this.amount * (1 - shelter);
    this.rain.visible = this.amount * (1 - shelter) > 0.02;
    this.mistMat.uniforms.uAmount.value = 1 - shelter * 0.8;
  }
}
