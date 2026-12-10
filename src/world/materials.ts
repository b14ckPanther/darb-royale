import * as THREE from 'three';

/** Darb Island palette: night greens with gold light. */
export const PAL = {
  ink: 0x050d0a,
  night: 0x08160f,
  deep: 0x0c2219,
  forest: 0x12362a,
  jade: 0x1e5a44,
  moss: 0x2f6b4f,
  mint: 0x7fe0b4,
  gold: 0xffc45e,
  goldDeep: 0xe2962a,
  goldPale: 0xffe6b0,
  cream: 0xd8d0b4,
  bone: 0xa9a48c,
  steel: 0x4a5a54,
  white: 0xffffff,
} as const;

export interface MatDef {
  tex?: string; // folder under /textures
  color: number;
  rough?: number;
  metal?: number;
  /** Metres covered by one texture tile (world-space box mapping). */
  tile?: number;
  normalScale?: number;
  emissive?: number;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
  envIntensity?: number;
  /** Wet-street treatment: puddles that reflect lights. */
  wet?: number;
  flat?: boolean; // no texture maps at all
  useRough?: boolean;
}

export const MATS: Record<string, MatDef> = {
  // ground
  asphalt: { tex: 'asphalt', color: 0x8f9a94, rough: 0.82, tile: 5, wet: 1, useRough: true },
  paving: { tex: 'paving', color: 0xa9b3a6, rough: 0.8, tile: 3, wet: 0.6, useRough: true },
  plaza: { tex: 'tiles', color: 0x8fa89a, rough: 0.6, tile: 3.2, wet: 0.7 },
  grass: { tex: 'grass', color: 0x6f9a6a, rough: 1, tile: 4 },
  sand: { tex: 'plaster', color: 0xb9ad86, rough: 1, tile: 5 },
  rock: { tex: 'rock', color: 0x7d8a82, rough: 0.95, tile: 6 },
  // structure
  concrete: { tex: 'concrete', color: 0x9aa59c, rough: 0.86, tile: 4 },
  concrete_dark: { tex: 'concrete', color: 0x4d5b54, rough: 0.9, tile: 4 },
  concrete_green: { tex: 'concrete', color: 0x4f7a66, rough: 0.85, tile: 4 },
  brick: { tex: 'brick', color: 0x8e8a78, rough: 0.9, tile: 2.4, normalScale: 1.3 },
  brick_green: { tex: 'brick', color: 0x4d7563, rough: 0.9, tile: 2.4, normalScale: 1.3 },
  plaster_green: { tex: 'plaster', color: 0x2f6a52, rough: 0.92, tile: 3 },
  plaster_deep: { tex: 'plaster', color: 0x17402f, rough: 0.92, tile: 3 },
  plaster_cream: { tex: 'plaster', color: 0xcfc6a6, rough: 0.9, tile: 3 },
  metal_dark: { tex: 'metal_plates', color: 0x3c4a45, rough: 0.5, metal: 0.85, tile: 2.5 },
  metal_green: { tex: 'metal_plates', color: 0x2c6b52, rough: 0.48, metal: 0.8, tile: 2.5 },
  metal_trim: { color: 0x1b2420, rough: 0.42, metal: 0.9, flat: true },
  brass: { color: 0xc99a4a, rough: 0.32, metal: 1, flat: true, envIntensity: 1.4 },
  chrome: { color: 0xcfd6d2, rough: 0.12, metal: 1, flat: true, envIntensity: 1.5 },
  corrugated: { tex: 'corrugated', color: 0x3f7a62, rough: 0.6, metal: 0.6, tile: 2.2 },
  corrugated_dark: { tex: 'corrugated', color: 0x33423c, rough: 0.62, metal: 0.6, tile: 2.2 },
  container_a: { tex: 'corrugated', color: 0x1f6a50, rough: 0.6, metal: 0.5, tile: 2.4 },
  container_b: { tex: 'corrugated', color: 0xb98a34, rough: 0.62, metal: 0.5, tile: 2.4 },
  container_c: { tex: 'corrugated', color: 0x3a4a52, rough: 0.62, metal: 0.5, tile: 2.4 },
  rust: { tex: 'rust', color: 0x7f8a7c, rough: 0.8, metal: 0.4, tile: 2.5 },
  wood: { tex: 'wood_planks', color: 0x9a8a6a, rough: 0.8, tile: 2.6 },
  wood_dark: { tex: 'wood_planks', color: 0x4f4636, rough: 0.78, tile: 2.6 },
  tiles: { tex: 'tiles', color: 0x9db3a6, rough: 0.35, tile: 2.4 },
  tiles_dark: { tex: 'tiles', color: 0x30463d, rough: 0.3, tile: 2.4 },
  marble: { tex: 'marble', color: 0xb9c9bd, rough: 0.18, tile: 4, envIntensity: 1.2 },
  marble_green: { tex: 'marble', color: 0x3d8a6c, rough: 0.16, tile: 4, envIntensity: 1.2 },
  carpet: { tex: 'fabric', color: 0x1e4a3a, rough: 1, tile: 1.6 },
  fabric_gold: { tex: 'fabric', color: 0xb98d3a, rough: 1, tile: 1.4, side: THREE.DoubleSide },
  fabric_green: { tex: 'fabric', color: 0x2a6b52, rough: 1, tile: 1.4, side: THREE.DoubleSide },
  sandbag: { tex: 'fabric', color: 0x8d8566, rough: 1, tile: 0.9 },
  rubber: { color: 0x0b0e0d, rough: 0.9, flat: true },
  plastic_dark: { color: 0x121a17, rough: 0.55, flat: true },
  screen_off: { color: 0x020504, rough: 0.15, metal: 0.4, flat: true },
  trunk: { tex: 'rock', color: 0x6a5c44, rough: 1, tile: 1.2 },
  paint: { color: 0xb8b39a, rough: 0.7, flat: true },
  paint_gold: { color: 0xc9932e, rough: 0.6, flat: true, emissive: 0x3a2606, emissiveIntensity: 1 },
  seabed: { tex: 'rock', color: 0x1c3a30, rough: 1, tile: 9 },
  // glass
  glass: { color: 0x6fb39a, rough: 0.06, metal: 0.1, transparent: true, opacity: 0.2, flat: true, envIntensity: 1.6, side: THREE.DoubleSide },
  glass_gold: { color: 0xd8a74e, rough: 0.08, metal: 0.2, transparent: true, opacity: 0.3, flat: true, envIntensity: 1.6, side: THREE.DoubleSide },
  glass_dark: { color: 0x0a1f18, rough: 0.05, metal: 0.6, flat: true, envIntensity: 1.8 },
  // light emitters (bloom picks these up)
  glow_gold: { color: 0x000000, emissive: PAL.gold, emissiveIntensity: 3.2, flat: true },
  glow_gold_soft: { color: 0x1a1206, emissive: PAL.gold, emissiveIntensity: 1.1, flat: true },
  glow_warm: { color: 0x000000, emissive: 0xffdfa0, emissiveIntensity: 2.4, flat: true },
  glow_mint: { color: 0x000000, emissive: PAL.mint, emissiveIntensity: 2.0, flat: true },
  glow_mint_soft: { color: 0x04130d, emissive: 0x39c48e, emissiveIntensity: 0.8, flat: true },
  glow_red: { color: 0x000000, emissive: 0xff5a3c, emissiveIntensity: 2.2, flat: true },
};

const loader = new THREE.TextureLoader();
const texCache = new Map<string, THREE.Texture>();
const matCache = new Map<string, THREE.MeshStandardMaterial>();
let maxAniso = 4;
/** Uniforms shared by every wet-surface material. */
export const wetUniforms = { uWet: { value: 1 }, uTime: { value: 0 } };

export function setMaxAnisotropy(v: number) {
  maxAniso = Math.min(8, v);
}

function tex(folder: string, map: 'color' | 'normal' | 'rough'): THREE.Texture {
  const key = `${folder}/${map}`;
  let t = texCache.get(key);
  if (t) return t;
  t = loader.load(`./textures/${folder}/${map}.jpg`, undefined, undefined, () => {
    console.warn(`[materials] texture missing: ${key}`);
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAniso;
  if (map === 'color') t.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, t);
  return t;
}

/** Adds rain-wet puddles to a standard material: world-space noise lowers roughness and darkens albedo. */
function applyWet(m: THREE.MeshStandardMaterial, amount: number) {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = wetUniforms.uWet;
    shader.uniforms.uWetAmount = { value: amount };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWetPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWetPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWetPos;
        uniform float uWet; uniform float uWetAmount;
        float wHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float wNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(wHash(i), wHash(i+vec2(1,0)), f.x), mix(wHash(i+vec2(0,1)), wHash(i+vec2(1,1)), f.x), f.y); }
        float wFbm(vec2 p){ return 0.55*wNoise(p) + 0.3*wNoise(p*2.13+7.1) + 0.15*wNoise(p*4.7+3.3); }
        float gPuddle = 0.0;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        gPuddle = smoothstep(0.5, 0.68, wFbm(vWetPos.xz * 0.16)) * uWet * uWetAmount * step(0.5, vNormal.y);
        diffuseColor.rgb *= mix(1.0, 0.45, gPuddle) * mix(1.0, 0.78, uWet * uWetAmount);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor * mix(1.0, 0.72, uWet * uWetAmount), 0.035, gPuddle);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        normal = normalize(mix(normal, nonPerturbedNormal, gPuddle * 0.92));`,
      );
  };
  m.customProgramCacheKey = () => `wet${amount}`;
}

export function mat(key: string): THREE.MeshStandardMaterial {
  let m = matCache.get(key);
  if (m) return m;
  const d = MATS[key];
  if (!d) throw new Error(`Unknown material: ${key}`);
  m = new THREE.MeshStandardMaterial({
    color: d.color,
    roughness: d.rough ?? 0.8,
    metalness: d.metal ?? 0,
    transparent: d.transparent ?? false,
    opacity: d.opacity ?? 1,
    side: d.side ?? THREE.FrontSide,
    envMapIntensity: d.envIntensity ?? 1,
  });
  m.name = key;
  if (d.emissive !== undefined) {
    m.emissive = new THREE.Color(d.emissive);
    m.emissiveIntensity = d.emissiveIntensity ?? 1;
  }
  if (d.tex && !d.flat) {
    m.map = tex(d.tex, 'color');
    m.normalMap = tex(d.tex, 'normal');
    m.normalScale = new THREE.Vector2(d.normalScale ?? 1, d.normalScale ?? 1);
    if (d.useRough) m.roughnessMap = tex(d.tex, 'rough');
  }
  if (d.transparent) m.depthWrite = false;
  if (d.wet) applyWet(m, d.wet);
  matCache.set(key, m);
  return m;
}

export const tileSize = (key: string) => MATS[key]?.tile ?? 3;
export const allMaterials = () => [...matCache.values()];

/** Emissive material with a custom colour/intensity (signs, accents). Cached by key. */
export function glowMat(color: number, intensity: number): THREE.MeshStandardMaterial {
  const key = `glow_${color.toString(16)}_${intensity}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: intensity, roughness: 0.6 });
    m.name = key;
    matCache.set(key, m);
  }
  return m;
}
