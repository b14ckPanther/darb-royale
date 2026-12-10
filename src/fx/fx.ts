import * as THREE from 'three';

function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const softDot = () => canvasTex(64, (g, s) => {
  const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.3, 'rgba(255,255,255,0.6)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, s, s);
});

const flashTex = () => canvasTex(128, (g, s) => {
  g.translate(s / 2, s / 2);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, s / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.25, 'rgba(255,255,255,0.5)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.beginPath(); g.arc(0, 0, s / 2, 0, Math.PI * 2); g.fill();
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 6; i++) {
    g.rotate(Math.PI / 3 + (i % 2) * 0.2);
    const lg = g.createLinearGradient(0, 0, s / 2, 0);
    lg.addColorStop(0, 'rgba(255,255,255,0.9)');
    lg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = lg;
    g.beginPath(); g.moveTo(0, -3); g.lineTo(s / 2, 0); g.lineTo(0, 3); g.fill();
  }
});

const ringTex = () => canvasTex(128, (g, s) => {
  const gr = g.createRadialGradient(s / 2, s / 2, s * 0.3, s / 2, s / 2, s / 2);
  gr.addColorStop(0, 'rgba(255,255,255,0)');
  gr.addColorStop(0.72, 'rgba(255,255,255,0.9)');
  gr.addColorStop(0.86, 'rgba(255,255,255,0.35)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, s, s);
});

// ------------------------------------------------------------------ particles (CPU sim, one draw call)

const MAX_P = 2600;

class Particles {
  points: THREE.Points;
  private pos = new Float32Array(MAX_P * 3);
  private col = new Float32Array(MAX_P * 3);
  private size = new Float32Array(MAX_P);
  private vel = new Float32Array(MAX_P * 3);
  private life = new Float32Array(MAX_P);
  private maxLife = new Float32Array(MAX_P);
  private grav = new Float32Array(MAX_P);
  private drag = new Float32Array(MAX_P);
  private baseSize = new Float32Array(MAX_P);
  private baseCol = new Float32Array(MAX_P * 3);
  private cursor = 0;
  alive = 0;

  constructor(scene: THREE.Scene) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uMap: { value: softDot() }, uScale: { value: 1 } },
      vertexShader: /* glsl */ `attribute float size; attribute vec3 color; varying vec3 vColor; uniform float uScale;
        void main(){ vColor = color; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = size * uScale / max(0.1, -mv.z); }`,
      fragmentShader: /* glsl */ `uniform sampler2D uMap; varying vec3 vColor;
        void main(){ float a = texture2D(uMap, gl_PointCoord).a; gl_FragColor = vec4(vColor * a, a); }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.name = 'fx:particles';
    this.points.renderOrder = 6;
    scene.add(this.points);
  }

  setViewport(h: number, fovDeg: number) {
    (this.points.material as THREE.ShaderMaterial).uniforms.uScale.value = h / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: THREE.Color, size: number, life: number, gravity = 0, drag = 0) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % MAX_P;
    const o = i * 3;
    this.pos[o] = x; this.pos[o + 1] = y; this.pos[o + 2] = z;
    this.vel[o] = vx; this.vel[o + 1] = vy; this.vel[o + 2] = vz;
    this.baseCol[o] = color.r; this.baseCol[o + 1] = color.g; this.baseCol[o + 2] = color.b;
    this.life[i] = life; this.maxLife[i] = life;
    this.grav[i] = gravity; this.drag[i] = drag; this.baseSize[i] = size;
  }

  update(dt: number) {
    let alive = 0;
    const { pos, vel, life, maxLife, col, size, baseCol, baseSize, grav, drag } = this;
    for (let i = 0; i < MAX_P; i++) {
      if (life[i] <= 0) { if (size[i] !== 0) size[i] = 0; continue; }
      life[i] -= dt;
      const o = i * 3;
      const k = Math.max(0, 1 - drag[i] * dt);
      vel[o] *= k; vel[o + 1] = vel[o + 1] * k - grav[i] * dt; vel[o + 2] *= k;
      pos[o] += vel[o] * dt; pos[o + 1] += vel[o + 1] * dt; pos[o + 2] += vel[o + 2] * dt;
      const t = Math.max(0, life[i] / maxLife[i]);
      const f = t < 0.85 ? t / 0.85 : 1;
      col[o] = baseCol[o] * f; col[o + 1] = baseCol[o + 1] * f; col[o + 2] = baseCol[o + 2] * f;
      size[i] = baseSize[i] * (0.4 + 0.6 * t);
      alive++;
    }
    this.alive = alive;
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
    g.attributes.size.needsUpdate = true;
  }
}

// ------------------------------------------------------------------ beams (tracers)

const MAX_BEAMS = 72;

class Beams {
  mesh: THREE.Mesh;
  private start = new Float32Array(MAX_BEAMS * 3);
  private end = new Float32Array(MAX_BEAMS * 3);
  private color = new Float32Array(MAX_BEAMS * 4); // rgb + width
  private fade = new Float32Array(MAX_BEAMS * 2); // alpha, head position 0..1
  private life = new Float32Array(MAX_BEAMS);
  private maxLife = new Float32Array(MAX_BEAMS);
  private cursor = 0;

  constructor(scene: THREE.Scene) {
    const base = new THREE.PlaneGeometry(1, 1, 1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.setAttribute('position', base.getAttribute('position'));
    g.setAttribute('uv', base.getAttribute('uv'));
    g.setAttribute('aStart', new THREE.InstancedBufferAttribute(this.start, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aEnd', new THREE.InstancedBufferAttribute(this.end, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.InstancedBufferAttribute(this.color, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aFade', new THREE.InstancedBufferAttribute(this.fade, 2).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = MAX_BEAMS;
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      vertexShader: /* glsl */ `attribute vec3 aStart; attribute vec3 aEnd; attribute vec4 aColor; attribute vec2 aFade;
        varying vec2 vUv; varying vec3 vColor; varying vec2 vFade;
        void main(){ vUv = uv; vColor = aColor.rgb; vFade = aFade;
          vec3 axis = aEnd - aStart; vec3 p = aStart + axis * uv.x;
          vec3 side = normalize(cross(axis, cameraPosition - p));
          p += side * (uv.y - 0.5) * aColor.a;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: /* glsl */ `varying vec2 vUv; varying vec3 vColor; varying vec2 vFade;
        void main(){ float across = clamp(1.0 - abs(vUv.y - 0.5) * 2.0, 0.0, 1.0); float core = pow(across, 3.0);
          // bright head travelling along the beam, fading tail behind it
          float head = smoothstep(0.0, 0.08, vFade.y - vUv.x + 0.08) * smoothstep(-0.55, 0.0, vUv.x - vFade.y);
          float a = (core * 1.6 + across * 0.35) * vFade.x * (0.25 + head * 1.4);
          gl_FragColor = vec4(vColor * a, a); }`,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'fx:beams';
    this.mesh.renderOrder = 7;
    scene.add(this.mesh);
  }

  spawn(a: THREE.Vector3, b: THREE.Vector3, color: THREE.Color, width: number, life: number) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % MAX_BEAMS;
    this.start.set([a.x, a.y, a.z], i * 3);
    this.end.set([b.x, b.y, b.z], i * 3);
    this.color.set([color.r, color.g, color.b, width], i * 4);
    this.life[i] = life; this.maxLife[i] = life;
  }

  update(dt: number) {
    for (let i = 0; i < MAX_BEAMS; i++) {
      if (this.life[i] <= 0) { this.fade[i * 2] = 0; continue; }
      this.life[i] -= dt;
      const t = Math.max(0, this.life[i] / this.maxLife[i]);
      this.fade[i * 2] = t;
      this.fade[i * 2 + 1] = (1 - t) * 1.6;
    }
    const g = this.mesh.geometry;
    g.attributes.aStart.needsUpdate = true;
    g.attributes.aEnd.needsUpdate = true;
    g.attributes.aColor.needsUpdate = true;
    g.attributes.aFade.needsUpdate = true;
  }
}

// ------------------------------------------------------------------ sprites: flashes, rings, scorch marks

interface Billboard {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  grow: number;
  base: number;
  kind: 'flash' | 'ring' | 'mark';
}

export class Fx {
  particles: Particles;
  beams: Beams;
  private boards: Billboard[] = [];
  private flashMat: THREE.MeshBasicMaterial;
  private ringMat: THREE.MeshBasicMaterial;
  private markMat: THREE.MeshBasicMaterial;
  private quad = new THREE.PlaneGeometry(1, 1);
  private lights: { light: THREE.PointLight; life: number; maxLife: number; peak: number }[] = [];
  private c = new THREE.Color();
  private c2 = new THREE.Color();
  private marks: THREE.Mesh[] = [];
  private markCursor = 0;

  constructor(private scene: THREE.Scene, private camera: THREE.PerspectiveCamera) {
    this.particles = new Particles(scene);
    this.beams = new Beams(scene);
    const common = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false } as const;
    this.flashMat = new THREE.MeshBasicMaterial({ ...common, map: flashTex() });
    this.ringMat = new THREE.MeshBasicMaterial({ ...common, map: ringTex(), side: THREE.DoubleSide });
    this.markMat = new THREE.MeshBasicMaterial({ ...common, map: softDot(), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });
    for (let i = 0; i < 4; i++) {
      const light = new THREE.PointLight(0xffc45e, 0, 16, 1.6);
      scene.add(light);
      this.lights.push({ light, life: 0, maxLife: 1, peak: 0 });
    }
    for (let i = 0; i < 40; i++) {
      const m = new THREE.Mesh(this.quad, this.markMat.clone());
      m.visible = false;
      m.name = 'fx:mark';
      m.renderOrder = 5;
      scene.add(m);
      this.marks.push(m);
    }
  }

  setViewport(h: number) {
    this.particles.setViewport(h, this.camera.fov);
  }

  private board(kind: Billboard['kind'], mat: THREE.MeshBasicMaterial, pos: THREE.Vector3, size: number, color: number | THREE.Color, life: number, grow = 0): Billboard {
    let b = this.boards.find((x) => x.life <= 0 && x.kind === kind);
    if (!b) {
      const mesh = new THREE.Mesh(this.quad, mat.clone());
      mesh.name = `fx:${kind}`;
      mesh.renderOrder = 8;
      this.scene.add(mesh);
      b = { mesh, life: 0, maxLife: 1, grow: 0, base: 1, kind };
      this.boards.push(b);
    }
    b.mesh.visible = true;
    b.mesh.position.copy(pos);
    b.mesh.scale.setScalar(size);
    (b.mesh.material as THREE.MeshBasicMaterial).color.set(color as any);
    b.life = b.maxLife = life;
    b.grow = grow;
    b.base = size;
    return b;
  }

  /** Short dynamic light (muzzle flashes, impacts, explosions). */
  flashLight(pos: THREE.Vector3, color: number, intensity: number, range: number, life: number) {
    let slot = this.lights[0];
    for (const l of this.lights) if (l.life < slot.life) slot = l;
    slot.light.position.copy(pos);
    slot.light.color.set(color);
    slot.light.distance = range;
    slot.life = slot.maxLife = life;
    slot.peak = intensity;
  }

  muzzleFlash(pos: THREE.Vector3, dir: THREE.Vector3, color: number, size = 0.5, light = true) {
    const b = this.board('flash', this.flashMat, pos, size * (0.8 + Math.random() * 0.5), color, 0.055);
    b.mesh.rotation.z = Math.random() * Math.PI;
    this.c.set(color);
    for (let i = 0; i < 5; i++) {
      this.particles.spawn(pos.x, pos.y, pos.z,
        dir.x * (6 + Math.random() * 9) + (Math.random() - 0.5) * 3, dir.y * 8 + (Math.random() - 0.5) * 3, dir.z * (6 + Math.random() * 9) + (Math.random() - 0.5) * 3,
        this.c, 0.09, 0.12 + Math.random() * 0.1, 0, 5);
    }
    if (light) this.flashLight(pos, color, 9, 9, 0.06);
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3, color: number, width = 0.07, life = 0.11) {
    this.c.set(color).multiplyScalar(2.6);
    this.beams.spawn(from, to, this.c, width, life);
  }

  /** Sparks + glow where a shot lands on level geometry. */
  impact(pos: THREE.Vector3, normal: THREE.Vector3, color: number, power = 1) {
    this.c.set(color);
    this.c2.set(0xffffff).lerp(this.c, 0.5);
    const n = Math.round(9 * power);
    for (let i = 0; i < n; i++) {
      const s = 2.5 + Math.random() * 6 * power;
      this.particles.spawn(pos.x, pos.y, pos.z,
        (normal.x + (Math.random() - 0.5) * 1.5) * s, (normal.y + (Math.random() - 0.3) * 1.5) * s, (normal.z + (Math.random() - 0.5) * 1.5) * s,
        i % 3 === 0 ? this.c2 : this.c, 0.06 + Math.random() * 0.06, 0.25 + Math.random() * 0.35, 13, 1.4);
    }
    this.board('flash', this.flashMat, pos, 0.55 * power, color, 0.09);
    // lingering hot mark on the surface
    const m = this.marks[this.markCursor];
    this.markCursor = (this.markCursor + 1) % this.marks.length;
    m.visible = true;
    m.position.copy(pos).addScaledVector(normal, 0.012);
    m.lookAt(pos.x + normal.x, pos.y + normal.y, pos.z + normal.z);
    m.scale.setScalar(0.22 * power);
    (m.material as THREE.MeshBasicMaterial).color.set(color);
    (m.material as THREE.MeshBasicMaterial).opacity = 1;
    m.userData.life = 2.2;
  }

  /** Energy splash when a combatant is hit. */
  hit(pos: THREE.Vector3, dir: THREE.Vector3, armor: boolean, power = 1) {
    this.c.set(armor ? 0x9fe8ff : 0xffd27a);
    const n = Math.round(8 * power);
    for (let i = 0; i < n; i++) {
      const s = 1.5 + Math.random() * 4;
      this.particles.spawn(pos.x, pos.y, pos.z,
        -dir.x * s + (Math.random() - 0.5) * 4, Math.random() * 3, -dir.z * s + (Math.random() - 0.5) * 4,
        this.c, 0.07 + Math.random() * 0.05, 0.3 + Math.random() * 0.3, 5, 2.5);
    }
    this.board('ring', this.ringMat, pos, 0.25, armor ? 0x9fe8ff : 0xffd27a, 0.16, 5).mesh.lookAt(this.camera.position);
  }

  /** Eliminated combatant: body turns to rising gold motes. */
  dissolve(center: THREE.Vector3, height: number) {
    this.c.set(0xffc45e);
    this.c2.set(0xfff0c0);
    for (let i = 0; i < 150; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * 0.38;
      const y = center.y + Math.random() * height;
      this.particles.spawn(center.x + Math.cos(a) * r, y, center.z + Math.sin(a) * r,
        Math.cos(a) * (0.3 + Math.random() * 1.2), 0.8 + Math.random() * 2.6, Math.sin(a) * (0.3 + Math.random() * 1.2),
        i % 4 === 0 ? this.c2 : this.c, 0.07 + Math.random() * 0.07, 0.9 + Math.random() * 1.6, -0.6, 0.9);
    }
    const p = center.clone(); p.y += height * 0.5;
    this.board('flash', this.flashMat, p, 2.6, 0xffc45e, 0.35, 2);
    const ring = this.board('ring', this.ringMat, new THREE.Vector3(center.x, center.y + 0.06, center.z), 0.6, 0xffc45e, 0.7, 6);
    ring.mesh.rotation.set(-Math.PI / 2, 0, 0);
    this.flashLight(p, 0xffc45e, 90, 16, 0.5);
  }

  /** Pickup sparkle. */
  pickup(pos: THREE.Vector3, color: number) {
    this.c.set(color);
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2;
      this.particles.spawn(pos.x, pos.y, pos.z, Math.cos(a) * 1.6, 1 + Math.random() * 2.5, Math.sin(a) * 1.6, this.c, 0.07, 0.4 + Math.random() * 0.3, 2, 2);
    }
    const ring = this.board('ring', this.ringMat, pos, 0.3, color, 0.3, 1.3);
    ring.mesh.rotation.set(-Math.PI / 2, 0, 0);
  }

  groundRing(pos: THREE.Vector3, color: number, size: number, life = 0.5, grow = 5) {
    const ring = this.board('ring', this.ringMat, new THREE.Vector3(pos.x, pos.y + 0.05, pos.z), size, color, life, grow);
    ring.mesh.rotation.set(-Math.PI / 2, 0, 0);
  }

  explosion(pos: THREE.Vector3, color: number, radius: number) {
    this.c.set(color);
    this.c2.set(0xfff4d0);
    for (let i = 0; i < 90; i++) {
      const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u);
      const s = 4 + Math.random() * radius * 3.2;
      this.particles.spawn(pos.x, pos.y, pos.z, Math.cos(a) * r * s, Math.abs(u) * s * 0.9 + 1, Math.sin(a) * r * s, i % 3 ? this.c : this.c2, 0.1 + Math.random() * 0.12, 0.35 + Math.random() * 0.7, 7, 1.6);
    }
    this.board('flash', this.flashMat, pos, radius * 1.5, color, 0.22, 6);
    const ring = this.board('ring', this.ringMat, new THREE.Vector3(pos.x, pos.y + 0.08, pos.z), 1, color, 0.45, radius * 5);
    ring.mesh.rotation.set(-Math.PI / 2, 0, 0);
    this.flashLight(pos, color, 220, radius * 4.5, 0.4);
  }

  /** Dust / debris puff (landings, breaking props). */
  puff(pos: THREE.Vector3, color: number, count: number, speed: number, size = 0.12) {
    this.c.set(color);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      this.particles.spawn(pos.x, pos.y + 0.05, pos.z, Math.cos(a) * speed * (0.4 + Math.random()), Math.random() * speed * 0.6, Math.sin(a) * speed * (0.4 + Math.random()), this.c, size, 0.35 + Math.random() * 0.4, 3, 3);
    }
  }

  /** Thin ambient trail mote (drop streaks, projectiles). */
  mote(pos: THREE.Vector3, color: number, size = 0.1, life = 0.5, spread = 0.2) {
    this.c.set(color);
    this.particles.spawn(pos.x + (Math.random() - 0.5) * spread, pos.y + (Math.random() - 0.5) * spread, pos.z + (Math.random() - 0.5) * spread, 0, 0.2, 0, this.c, size, life, 0, 1);
  }

  update(dt: number) {
    this.particles.update(dt);
    this.beams.update(dt);
    for (const b of this.boards) {
      if (b.life <= 0) continue;
      b.life -= dt;
      const t = Math.max(0, b.life / b.maxLife);
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = t;
      b.mesh.scale.setScalar(b.base + b.grow * (1 - t));
      if (b.kind === 'flash') b.mesh.quaternion.copy(this.camera.quaternion);
      if (b.life <= 0) b.mesh.visible = false;
    }
    for (const l of this.lights) {
      if (l.life <= 0) { if (l.light.intensity !== 0) l.light.intensity = 0; continue; }
      l.life -= dt;
      l.light.intensity = l.peak * Math.max(0, l.life / l.maxLife);
    }
    for (const m of this.marks) {
      if (!m.visible) continue;
      m.userData.life -= dt;
      (m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, Math.min(1, m.userData.life / 1.2));
      if (m.userData.life <= 0) m.visible = false;
    }
  }
}
