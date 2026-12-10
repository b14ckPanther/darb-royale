import * as THREE from 'three';
import type { Kit } from './kit';
import { glowMat } from './materials';
import type { ProjectConfig, RoomConfig } from '../config/projects';

/**
 * Branded dressing for the project buildings: displays that show a project's real screens, plaques, posters,
 * murals, logo plates and accent lighting. Everything is added to the building's Kit, so every framed piece gets
 * its collider from its own geometry; the lit faces are paper-thin panels that sit flush on those solids.
 * All helpers take the building's LOCAL coordinates; `ry` 0 faces +Z (front), PI/2 faces +X, PI faces -Z.
 */

type Proj = ProjectConfig | RoomConfig;

/** Clock shared by animated materials (live map, globe). Advanced once per frame by the game. */
export const fxTime = { value: 0 };

const loader = new THREE.TextureLoader();
const texCache = new Map<string, THREE.Texture>();
const matCache = new Map<string, THREE.Material>();

export function imageTexture(path: string): THREE.Texture {
  let t = texCache.get(path);
  if (!t) {
    t = loader.load(`./${path}`, undefined, undefined, () => console.warn(`[brand] image missing: ${path}`));
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    texCache.set(path, t);
  }
  return t;
}

/** Self-lit image panel (screens, signs, posters). `intensity` 1 = as authored; signs use more so they bloom. */
export function imageMat(path: string, intensity = 1): THREE.MeshStandardMaterial {
  const key = `${path}|${intensity}`;
  let m = matCache.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: 0x020403, emissive: 0xffffff, emissiveMap: imageTexture(path), emissiveIntensity: intensity, roughness: 1, metalness: 0, envMapIntensity: 0 });
    // matte on purpose: a glossy panel picks up a glare spot from every nearby light and washes the image out
    m.name = `image:${path}`;
    matCache.set(key, m);
  }
  return m;
}

/** Logo with transparency (PNG mark) for plates and totems. */
export function logoMat(path: string, intensity = 1.6): THREE.MeshStandardMaterial {
  const key = `logo|${path}|${intensity}`;
  let m = matCache.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    const t = imageTexture(path);
    m = new THREE.MeshStandardMaterial({ color: 0x000000, map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: intensity, alphaTest: 0.35, transparent: false, roughness: 0.5 });
    m.name = `logo:${path}`;
    matCache.set(key, m);
  }
  return m;
}

const _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);
function face(k: Kit, material: THREE.Material, w: number, h: number, x: number, y: number, z: number, ry: number, out: number) {
  const g = new THREE.PlaneGeometry(w, h);
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x + Math.sin(ry) * out, y, z + Math.cos(ry) * out), _q.setFromAxisAngle(_up, ry).clone(), new THREE.Vector3(1, 1, 1),
  );
  k.add('glow_gold', g, m, { solid: false, keepUV: true, material, shadow: false, hint: 'box' });
}

export interface DisplayOpts {
  /** Width / height. Screens are 1.6, billboards 2, posters 0.667, plaques 2, signs 4. */
  aspect?: number;
  /** Frame material key (default dark metal). Pass false for a frameless flush panel on an existing wall. */
  frame?: string | false;
  /** Light the display throws into the room (0 = none). */
  light?: number;
  lightColor?: number;
  intensity?: number;
  depth?: number;
}

/**
 * A framed, lit display. (x, y, z) is the centre of the screen; it faces along `ry`.
 * With a frame it is a solid slab `depth` thick whose back sits against whatever is behind it.
 */
export function display(k: Kit, image: string, x: number, y: number, z: number, w: number, ry = 0, o: DisplayOpts = {}) {
  const aspect = o.aspect ?? 1.6;
  const h = w / aspect;
  const depth = o.depth ?? 0.12;
  if (o.frame !== false) {
    k.box(o.frame ?? 'metal_trim', w + 0.14, h + 0.14, depth, x - Math.sin(ry) * (depth / 2), y, z - Math.cos(ry) * (depth / 2), { ry });
    face(k, imageMat(image, o.intensity ?? 1), w, h, x, y, z, ry, 0.006);
  } else face(k, imageMat(image, o.intensity ?? 1), w, h, x, y, z, ry, 0.012);
  if (o.light) k.light(x + Math.sin(ry) * 1.4, y, z + Math.cos(ry) * 1.4, 'accent', o.lightColor ?? 0xbfe8d8, o.light, 7 + w);
}

/** One of the project's interior screens (index into its `images.screens`). */
export function screen(k: Kit, p: Proj, index: number, x: number, y: number, z: number, w: number, ry = 0, o: DisplayOpts = {}) {
  const list = p.images.screens;
  display(k, list[index % list.length], x, y, z, w, ry, { light: 0.55, lightColor: p.accent, ...o });
}

/** Brass plaque: what the project is, my role, and its "in progress" line. Mount it at eye height (y ≈ 1.5). */
export function plaque(k: Kit, p: Proj, x: number, y: number, z: number, ry = 0, w = 1.5) {
  display(k, p.images.plaque, x, y, z, w, ry, { aspect: 2, frame: 'brass', depth: 0.06, intensity: 0.9 });
}

export function poster(k: Kit, p: Proj, x: number, y: number, z: number, ry = 0, w = 1.4) {
  display(k, p.images.poster, x, y, z, w, ry, { aspect: 2 / 3, depth: 0.06, intensity: 0.85 });
}

/** The project's lit name sign (4:1). Back it against a wall or carry it on a structure you build. */
export function nameSign(k: Kit, p: Proj, x: number, y: number, z: number, w: number, ry = 0) {
  display(k, p.images.sign, x, y, z, w, ry, { aspect: 4, depth: 0.2, intensity: 1.55, light: 0.7, lightColor: p.accent });
}

/** Large frameless image painted on an existing solid wall (it must sit on a wall face; it has no collider). */
export function mural(k: Kit, image: string, x: number, y: number, z: number, w: number, ry = 0, aspect = 1.6, intensity = 0.7) {
  display(k, image, x, y, z, w, ry, { aspect, frame: false, intensity });
}

/** Round or square logo plate: a solid dark backing with the project's mark glowing on it. */
export function logoPlate(k: Kit, p: Proj, x: number, y: number, z: number, size: number, ry = 0, backing = 'metal_trim') {
  k.box(backing, size + 0.16, size + 0.16, 0.1, x - Math.sin(ry) * 0.05, y, z - Math.cos(ry) * 0.05, { ry });
  face(k, logoMat(p.images.logo), size, size, x, y, z, ry, 0.008);
}

/** Thin glowing strip in a brand colour (must lie flush on a solid part: it has no collider of its own). */
export function accentStrip(k: Kit, color: number, sx: number, sy: number, sz: number, x: number, y: number, z: number, ry = 0, intensity = 2.6) {
  k.box('glow_gold', sx, sy, sz, x, y, z, { ry, solid: false, shadow: false, material: glowMat(color, intensity) });
}

/** Solid glowing bar in a brand colour (has its own collider; use for free-standing neon). */
export function neonBar(k: Kit, color: number, sx: number, sy: number, sz: number, x: number, y: number, z: number, ry = 0, intensity = 2.6) {
  k.box('glow_gold', Math.max(sx, 0.05), Math.max(sy, 0.05), Math.max(sz, 0.05), x, y, z, { ry, shadow: false, material: glowMat(color, intensity) });
}

/** Painted surface in a brand colour (a solid, non-glowing material: canopy fascias, doors, stripes). */
export function paintMat(color: number, rough = 0.55, metal = 0.25, glow = 0.12): THREE.MeshStandardMaterial {
  const key = `paint|${color}|${rough}|${metal}|${glow}`;
  let m = matCache.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, emissive: color, emissiveIntensity: glow });
    m.name = key;
    matCache.set(key, m);
  }
  return m;
}

/** A pooled light in the project's accent colour. */
export function accentLight(k: Kit, p: Proj | number, x: number, y: number, z: number, intensity = 0.9, range = 12) {
  k.light(x, y, z, 'accent', typeof p === 'number' ? p : p.accent, intensity, range);
}

/**
 * Glowing text (street names, neon). Returns a self-lit material with the text centred on a `w` x `h` panel
 * (metres decide the aspect). `bg` null = transparent background (only the letters show).
 */
export function textMat(text: string, color: number, w: number, h: number, bg: number | null = 0x040806, intensity = 2.2): THREE.MeshStandardMaterial {
  const key = `text|${text}|${color}|${w}|${h}|${bg}|${intensity}`;
  let m = matCache.get(key) as THREE.MeshStandardMaterial | undefined;
  if (m) return m;
  const H = 128, W = Math.max(64, Math.round((w / h) * H));
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  if (bg !== null) { g.fillStyle = '#' + bg.toString(16).padStart(6, '0'); g.fillRect(0, 0, W, H); }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = 92;
  const font = (px: number) => `${px}px 'DIN Condensed','Avenir Next Condensed','Bahnschrift Condensed','Arial Narrow',sans-serif`;
  const label = text.toUpperCase().split('').join('\u200a');
  g.font = font(size);
  while (g.measureText(label).width > W * 0.92 && size > 24) { size -= 4; g.font = font(size); }
  g.fillStyle = '#' + color.toString(16).padStart(6, '0');
  g.fillText(label, W / 2, H / 2 + size * 0.07);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  m = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: intensity, roughness: 0.5, ...(bg === null ? { map: t, alphaTest: 0.3 } : {}) });
  m.name = `text:${text}`;
  matCache.set(key, m);
  return m;
}

/** A flat lit panel with any material, flush on a solid part (no collider of its own). */
export function panel(k: Kit, material: THREE.Material, w: number, h: number, x: number, y: number, z: number, ry = 0) {
  face(k, material, w, h, x, y, z, ry, 0.008);
}

// ------------------------------------------------------------------ animated materials

/**
 * "Live map" display material: the project's map screenshot with pulsing location pins and a slow scan line.
 * `pins` are UV positions on the image (0..1, v up).
 */
export function liveMapMat(image: string, pins: [number, number][], color = 0xd9a54c): THREE.Material {
  const key = `livemap|${image}`;
  let m = matCache.get(key);
  if (m) return m;
  const c = new THREE.Color(color);
  const mat = new THREE.MeshBasicMaterial({ map: imageTexture(image), toneMapped: false });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = fxTime;
    sh.uniforms.uPins = { value: pins.slice(0, 8).map(([u, v]) => new THREE.Vector2(u, v)) };
    sh.uniforms.uPinColor = { value: c };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uTime; uniform vec2 uPins[${Math.min(8, pins.length)}]; uniform vec3 uPinColor;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        diffuseColor.rgb *= 0.92;
        for (int i = 0; i < ${Math.min(8, pins.length)}; i++) {
          vec2 d = (vMapUv - uPins[i]) * vec2(1.6, 1.0);
          float r = length(d);
          float ph = fract(uTime * 0.45 + float(i) * 0.37);
          float ring = smoothstep(0.012, 0.0, abs(r - ph * 0.07)) * (1.0 - ph);
          float dot_ = smoothstep(0.011, 0.006, r);
          diffuseColor.rgb = mix(diffuseColor.rgb, uPinColor * 1.6, clamp(ring * 0.9 + dot_, 0.0, 1.0));
        }
        float scan = smoothstep(0.02, 0.0, abs(vMapUv.x - fract(uTime * 0.06))) * 0.12;
        diffuseColor.rgb += uPinColor * scan;`);
  };
  mat.customProgramCacheKey = () => key;
  mat.name = key;
  matCache.set(key, mat);
  return mat;
}

/** A framed live map display (see `liveMapMat`). */
export function liveMap(k: Kit, image: string, pins: [number, number][], x: number, y: number, z: number, w: number, ry = 0, color = 0xd9a54c, depth = 0.16) {
  const h = w / 1.6;
  k.box('metal_trim', w + 0.2, h + 0.2, depth, x - Math.sin(ry) * (depth / 2), y, z - Math.cos(ry) * (depth / 2), { ry });
  face(k, liveMapMat(image, pins, color), w, h, x, y, z, ry, 0.006);
  k.light(x + Math.sin(ry) * 2, y, z + Math.cos(ry) * 2, 'accent', 0xfff1cc, 0.9, 10 + w);
}

// Coarse outlines of the continents in [longitude, latitude] degrees: enough for a dot-matrix globe.
const LAND: [number, number][][] = [
  [[-165, 62], [-140, 70], [-95, 72], [-80, 62], [-60, 52], [-66, 44], [-76, 35], [-81, 26], [-97, 26], [-97, 18], [-87, 14], [-80, 9], [-104, 19], [-117, 32], [-124, 42], [-124, 49], [-135, 58], [-155, 58]],
  [[-55, 82], [-22, 80], [-22, 70], [-42, 60], [-52, 66], [-60, 76]],
  [[-80, 9], [-62, 10], [-50, 0], [-35, -7], [-39, -18], [-48, -27], [-57, -38], [-66, -47], [-70, -54], [-74, -45], [-70, -18], [-80, -5]],
  [[-9, 37], [-9, 43], [-1, 44], [-4, 48], [3, 51], [9, 54], [8, 58], [15, 56], [24, 60], [28, 70], [16, 68], [5, 61], [-2, 58], [-6, 50], [2, 43], [12, 44], [18, 40], [23, 37], [27, 41], [40, 42], [40, 47], [30, 46], [30, 55], [40, 62], [60, 68], [60, 55], [50, 45], [35, 36], [20, 36]],
  [[-17, 21], [-10, 32], [10, 37], [22, 32], [32, 31], [37, 20], [43, 11], [51, 11], [42, -2], [40, -15], [35, -24], [28, -33], [19, -34], [12, -17], [9, 3], [-8, 5], [-17, 12]],
  [[35, 36], [50, 45], [60, 55], [60, 68], [90, 76], [140, 72], [180, 68], [170, 60], [143, 52], [135, 43], [128, 37], [122, 30], [120, 23], [109, 18], [105, 9], [100, 13], [97, 22], [89, 22], [80, 14], [77, 8], [72, 20], [61, 25], [56, 26], [52, 16], [43, 13], [35, 28]],
  [[114, -22], [122, -17], [130, -12], [137, -12], [142, -11], [146, -19], [153, -26], [150, -37], [140, -38], [131, -32], [116, -34]],
  [[95, 5], [105, -6], [116, -8], [120, -2], [118, 5], [104, 2]], [[130, 32], [141, 41], [142, 36], [134, 33]], [[44, -13], [50, -15], [47, -25], [44, -22]],
];

function inside(poly: [number, number][], x: number, y: number) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Attack origins and sensor regions for the globe: [lon, lat] pairs. */
const SENSORS: [number, number][] = [[-78, 39], [8, 50], [103, 1], [35, 32]];
const ORIGINS: [number, number][] = [[116, 40], [37, 56], [-46, -23], [77, 28], [-99, 19], [28, -26], [127, 37], [-3, 40], [151, -34], [31, 30], [-122, 37], [100, 14]];

let globeTex: THREE.CanvasTexture | null = null;
function globeTexture(): THREE.CanvasTexture {
  if (globeTex) return globeTex;
  const W = 1024, H = 512;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  // R: land dots
  g.fillStyle = 'rgb(255,0,0)';
  for (let lat = -58; lat <= 80; lat += 3) for (let lon = -180; lon < 180; lon += 3) {
    if (LAND.some((p) => inside(p, lon, lat))) { g.beginPath(); g.arc(((lon + 180) / 360) * W, ((90 - lat) / 180) * H, 2.3, 0, Math.PI * 2); g.fill(); }
  }
  // G: arc mask, B: phase along the arc (0 at the attacker, 1 at the sensor)
  g.globalCompositeOperation = 'lighter';
  g.lineCap = 'round';
  ORIGINS.forEach(([lo, la], i) => {
    const [slo, sla] = SENSORS[i % SENSORS.length];
    const steps = 48;
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps, t1 = (s + 1) / steps;
      const pt = (t: number): [number, number] => [((lo + (slo - lo) * t + 180) / 360) * W, ((90 - (la + (sla - la) * t) - Math.sin(t * Math.PI) * 9) / 180) * H];
      const [x0, y0] = pt(t0), [x1, y1] = pt(t1);
      g.strokeStyle = `rgb(0,255,${Math.round(t0 * 255)})`;
      g.lineWidth = 3;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    }
  });
  g.globalCompositeOperation = 'source-over';
  globeTex = new THREE.CanvasTexture(cv);
  globeTex.wrapS = THREE.RepeatWrapping;
  globeTex.minFilter = THREE.LinearFilter;
  globeTex.generateMipmaps = false;
  return globeTex;
}

/**
 * Material for the Darb Ki attack globe: a slowly turning dot-matrix Earth with pulses of light running along
 * arcs from attackers to the sensors. Use it on a UV sphere added with `keepUV: true`.
 */
export function globeMat(land = 0x7fe0b4, arc = 0xff7a3d): THREE.Material {
  const key = `globe|${land}|${arc}`;
  let m = matCache.get(key);
  if (m) return m;
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: fxTime, uMap: { value: globeTexture() }, uLand: { value: new THREE.Color(land) }, uArc: { value: new THREE.Color(arc) } },
    vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `varying vec2 vUv; varying vec3 vN; varying vec3 vV; uniform float uTime; uniform sampler2D uMap; uniform vec3 uLand; uniform vec3 uArc;
      void main(){
        vec2 uv = vec2(vUv.x + uTime * 0.012, vUv.y);
        vec3 t = texture2D(uMap, uv).rgb;
        float fres = pow(1.0 - clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0), 2.5);
        vec2 gr = abs(fract(vec2(uv.x * 24.0, uv.y * 12.0)) - 0.5);
        float grid = smoothstep(0.47, 0.5, max(gr.x, gr.y)) * 0.22;
        vec3 col = vec3(0.012, 0.05, 0.038) + uLand * (t.r * 0.75 + grid * 0.5);
        float ph = fract(t.b - uTime * 0.35);
        float pulse = smoothstep(0.82, 1.0, ph) + smoothstep(0.18, 0.0, ph) * 0.4;
        col += uArc * t.g * (0.35 + pulse * 2.6);
        col += uLand * fres * 0.5;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  mat.name = key;
  matCache.set(key, mat);
  return mat;
}

/** Dark mirror for the Juryoku wall: reflects the room's lights. */
export function mirrorMat(): THREE.Material {
  let m = matCache.get('mirror');
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: 0x9fb8b0, metalness: 1, roughness: 0.05, envMapIntensity: 2.4 });
    m.name = 'mirror';
    matCache.set('mirror', m);
  }
  return m;
}
