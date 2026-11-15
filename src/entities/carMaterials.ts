import * as THREE from 'three';
import { clamp, damp } from '../core/math';

/**
 * The look of the Octavia. The model files only carry material NAMES (public/models/octavia-lod*.glb, written by
 * scripts/build-car.mjs); every material is made here, matched to the owner's photo of the real car:
 * deep metallic blue paint under clearcoat, satin carbon hood and roof, gloss black mirror caps / grille /
 * splitter, black wheels, the owner's yellow plates, and lamps that follow the car's state.
 */

export type LightMode = 'off' | 'parked' | 'day' | 'on';

export interface CarLightState {
  /**
   * off = dark; parked = strip, amber corners and tail lamps glow dimly; day = daytime running lights as in the
   * owner's photo (bright strip, amber corners, fog units, no beam); on = everything a driven car shows at night.
   */
  mode: LightMode;
  brake: boolean;
  reverse: boolean;
}

/** Carbon weave repeat: the model's carbon UVs span 5.12 m per unit, one tile of the texture is 12 mm of cloth. */
const CARBON_TILE = 0.012;
const CARBON_UV_SPAN = 5.12;

/** The owner's own registration, as on the photo of the real car. */
export const PLATE_TEXT = '40-588-53';

export class CarLook {
  readonly mats: Record<string, THREE.Material> = {};
  /** Smoothed lamp levels, 0..1 each. */
  private level = { drl: 0, head: 0, amber: 0, fog: 0, tail: 0, brake: 0, reverse: 0 };
  private lamp: Record<'drl' | 'head' | 'amber' | 'fog' | 'tail' | 'brake' | 'reverse', THREE.MeshStandardMaterial>;
  private glassIn = 0;
  private env: THREE.Texture | null = null;
  private envScale = -1;
  /** Each material's own share of the environment's reflections (its envMapIntensity as written below). */
  private envShare = new Map<THREE.MeshStandardMaterial, number>();
  private glass: { m: THREE.MeshStandardMaterial; out: number; inside: number }[] = [];
  state: CarLightState = { mode: 'parked', brake: false, reverse: false };

  constructor() {
    const tl = new THREE.TextureLoader();
    const carbonColor = tl.load('./textures/carbon/color.png');
    const carbonNormal = tl.load('./textures/carbon/normal.png');
    for (const t of [carbonColor, carbonNormal]) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.setScalar(CARBON_UV_SPAN / CARBON_TILE);
      t.anisotropy = 8;
    }
    carbonColor.colorSpace = THREE.SRGBColorSpace;
    const flakes = flakeNormal();

    const std = (name: string, p: THREE.MeshStandardMaterialParameters) => (this.mats[name] = Object.assign(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, ...p }), { name }));
    const phys = (name: string, p: THREE.MeshPhysicalMaterialParameters) => (this.mats[name] = Object.assign(new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, ...p }), { name }));

    // Body: deep metallic blue. The flake normal map roughens only the colour coat; the clearcoat over it stays
    // smooth, which is what makes metallic paint look deep rather than plastic.
    phys('paint', { color: 0x0a2890, metalness: 0.66, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.045, normalMap: flakes, normalScale: new THREE.Vector2(0.12, 0.12), envMapIntensity: 1.35 });
    // Hood and roof: carbon fibre, satin (a soft clearcoat, no mirror shine)
    phys('carbon', { map: carbonColor, color: 0x9a9da3, normalMap: carbonNormal, normalScale: new THREE.Vector2(0.55, 0.55), metalness: 0.25, roughness: 0.46, clearcoat: 0.4, clearcoatRoughness: 0.42, envMapIntensity: 0.9 });
    phys('gloss_black', { color: 0x040405, metalness: 0, roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 0.85 });
    // the splitter is gloss black too, but it sits in the bumper's shadow: it must not mirror the sky
    phys('splitter_black', { color: 0x040405, metalness: 0, roughness: 0.16, clearcoat: 0.6, clearcoatRoughness: 0.1, envMapIntensity: 0.22 });
    // grille slats, frame and honeycomb: black plastic with a sheen, not a mirror
    phys('grille_black', { color: 0x040405, metalness: 0, roughness: 0.42, specularIntensity: 0.45, envMapIntensity: 0.45 });
    // inside the headlights: smoked chrome, as on the real car (the housings read dark, not silver)
    std('smoked_chrome', { color: 0x24262a, metalness: 1, roughness: 0.32, envMapIntensity: 0.8 });
    std('satin_black', { color: 0x0b0b0c, metalness: 0, roughness: 0.62, envMapIntensity: 0.5 });
    std('frit', { color: 0x020202, metalness: 0, roughness: 0.5, envMapIntensity: 0.4 });
    std('rubber', { color: 0x090909, metalness: 0, roughness: 0.93, envMapIntensity: 0.25 });
    phys('rim', { color: 0x08080a, metalness: 0.65, roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.12, envMapIntensity: 1.2 });
    std('chrome', { color: 0xd9dee4, metalness: 1, roughness: 0.1, envMapIntensity: 1.5 });
    std('chrome_dark', { color: 0x4b4f55, metalness: 1, roughness: 0.24, envMapIntensity: 1.2 });
    std('disc', { color: 0x5d6164, metalness: 0.9, roughness: 0.45 });
    phys('caliper', { color: 0xb5121a, metalness: 0.2, roughness: 0.4, clearcoat: 0.5, clearcoatRoughness: 0.2 });
    std('mirror', { color: 0xe2e7ea, metalness: 1, roughness: 0.03, envMapIntensity: 1.6 });
    std('reflector_red', { color: 0x8c0a0a, metalness: 0.2, roughness: 0.28, emissive: 0x3a0000, emissiveIntensity: 0.5 });
    std('interior', { color: 0x15161a, metalness: 0, roughness: 0.85, envMapIntensity: 0.3 });
    std('interior_dark', { color: 0x09090a, metalness: 0, roughness: 0.9, envMapIntensity: 0.2 });
    std('seat', { color: 0x101013, metalness: 0, roughness: 0.74, envMapIntensity: 0.3 });

    // glass: tinted from outside, clear enough to drive by from inside (setInterior)
    const glass = (name: string, color: number, out: number, inside: number) => {
      const m = std(name, { color, metalness: 0, roughness: 0.04, transparent: true, opacity: out, depthWrite: false, envMapIntensity: 1.5 });
      this.glass.push({ m, out, inside });
      return m;
    };
    glass('glass', 0x070b0d, 0.66, 0.2);
    glass('glass_windshield', 0x0a1114, 0.5, 0.1).envMapIntensity = 2.4;
    glass('sunroof_glass', 0x030405, 0.84, 0.3);
    std('lens_clear', { color: 0xdfe6f0, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.1, depthWrite: false, envMapIntensity: 1.1 });
    std('lens_red', { color: 0x7a0306, metalness: 0, roughness: 0.06, transparent: true, opacity: 0.62, depthWrite: false, emissive: 0x500000, emissiveIntensity: 0.25, envMapIntensity: 1.5 });

    // lamps: plain parts whose glow is driven by update()
    const lamp = (name: string, color: number, emissive: number) => std(name, { color, metalness: 0.3, roughness: 0.3, emissive, emissiveIntensity: 0 });
    this.lamp = {
      drl: lamp('lamp_drl', 0xc9ced6, 0xe6eeff),
      head: Object.assign(lamp('lamp_head', 0x1b1f24, 0xfff0d2), { metalness: 0.9, roughness: 0.08 }), // a dark glass lens until it is lit
      amber: lamp('lamp_amber', 0xb8691a, 0xff8a00),
      fog: lamp('lamp_fog', 0xc4c8cc, 0xf4f6ff),
      tail: lamp('lamp_tail', 0x6a0a0a, 0xff1408),
      brake: lamp('lamp_brake', 0x5a0808, 0xff1206),
      reverse: lamp('lamp_reverse', 0xc9cdd2, 0xf6f8ff),
    };

    // the model designation on the grille, as on the photo: silver letters after a red mark
    const rs = badgeTexture();
    std('badge_rs', { map: rs, metalness: 0.5, roughness: 0.3, emissiveMap: rs, emissive: 0xffffff, emissiveIntensity: 0.08, side: THREE.FrontSide });
    const plate = plateTexture();
    std('plate', { map: plate, metalness: 0, roughness: 0.42, emissiveMap: plate, emissive: 0xffffff, emissiveIntensity: 0.16, side: THREE.FrontSide });
    for (const m of Object.values(this.mats)) this.envShare.set(m as THREE.MeshStandardMaterial, (m as THREE.MeshStandardMaterial).envMapIntensity);
    this.update(1, true);
  }

  /**
   * three.js applies a material's envMapIntensity only to an environment map set on the material itself; with the
   * scene's environment it is ignored and everything mirrors the sky equally (a gloss black splitter came out
   * white). So the scene's environment is handed to every car material, scaled by that material's share.
   */
  setEnvironment(env: THREE.Texture | null, intensity: number) {
    if (env === this.env && intensity === this.envScale) return;
    const swap = (env === null) !== (this.env === null);
    this.env = env;
    this.envScale = intensity;
    for (const [m, share] of this.envShare) {
      m.envMap = env;
      m.envMapIntensity = share * intensity;
      if (swap) m.needsUpdate = true;
    }
  }

  /** Brightness of every lamp for a state: [strip, projector, amber corner, fog, tail, brake, reverse], 0..1. */
  static levels(s: CarLightState) {
    const on = s.mode === 'on', parked = s.mode === 'parked', day = s.mode === 'day';
    return {
      drl: on || day ? 1 : parked ? 0.3 : 0,
      head: on ? 1 : 0,
      amber: on ? 1 : day ? 0.8 : parked ? 0.35 : 0,
      fog: on ? 1 : day ? 0.18 : 0,
      tail: on ? 1 : day ? 0.4 : parked ? 0.3 : 0,
      brake: s.brake && s.mode !== 'off' ? 1 : 0,
      reverse: s.reverse && s.mode === 'on' ? 1 : 0,
    };
  }

  /** How bright the headlamp beam is right now (0..1), for the spotlight and the glare sprites. */
  get beam() { return this.level.head; }
  get lampLevels() { return { ...this.level }; }

  /** Seen from the driver's seat the glass has to be nearly clear; from outside it is tinted. */
  setInterior(inside: boolean, dt: number) {
    this.glassIn = damp(this.glassIn, inside ? 1 : 0, 10, dt);
    for (const g of this.glass) g.m.opacity = g.out + (g.inside - g.out) * this.glassIn;
  }

  update(dt: number, snap = false) {
    const want = CarLook.levels(this.state);
    const L = this.level;
    for (const k of Object.keys(L) as (keyof typeof L)[]) {
      // filament-free LEDs: fast on, fast off; the brake lamp is immediate
      L[k] = snap ? want[k] : damp(L[k], want[k], k === 'brake' ? 40 : 14, dt);
      if (Math.abs(L[k] - want[k]) < 0.002) L[k] = want[k];
    }
    // emissive strengths are HDR on purpose: anything above ~1 blooms
    this.lamp.drl.emissiveIntensity = 7.5 * L.drl;
    this.lamp.head.emissiveIntensity = 9 * L.head;
    this.lamp.amber.emissiveIntensity = 0.06 + 2.6 * L.amber;
    this.lamp.fog.emissiveIntensity = 3 * L.fog;
    // braking also lifts the tail lamps a little, as the shared lens does on the real car
    this.lamp.tail.emissiveIntensity = 0.05 + 2.4 * clamp(L.tail + 0.25 * L.brake, 0, 1.25);
    this.lamp.brake.emissiveIntensity = 10 * L.brake;
    this.lamp.reverse.emissiveIntensity = 6.5 * L.reverse;
    (this.mats.lens_red as THREE.MeshStandardMaterial).emissiveIntensity = 0.12 + 0.5 * L.tail + 0.9 * L.brake;
  }
}

/** Fine random bumps for the paint's colour coat: metallic flake. */
function flakeNormal(): THREE.Texture {
  const N = 128;
  const data = new Uint8Array(N * N * 4);
  let s = 12345;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < N * N; i++) {
    const a = rnd() * Math.PI * 2, r = rnd();
    data[i * 4] = 128 + Math.cos(a) * r * 110;
    data[i * 4 + 1] = 128 + Math.sin(a) * r * 110;
    data[i * 4 + 2] = 255;
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/**
 * The number plate, as on the photo: a yellow plate with heavy black digits and a blue band with "IL" at its left
 * end, in a black frame with a line of small white text along the bottom. It carries the owner's own registration,
 * 40-588-53 (asked for by the owner). The phone numbers printed on the real frame are NOT reproduced: the frame
 * line carries the game's name instead.
 *
 * The glyphs are drawn as strokes rather than set in a font, so the plate looks the same on every machine.
 */
export function plateTexture(text = PLATE_TEXT): THREE.CanvasTexture {
  // the plate face in the model is 560 x 158 mm; 2 px per mm
  const W = 1120, H = 316;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const mm = 2;
  g.fillStyle = '#060606';
  g.fillRect(0, 0, W, H);
  // plate: 520 x 114 mm, 20 mm in from the sides, 8 mm from the top
  const px = 20 * mm, py = 8 * mm, pw = 520 * mm, ph = 114 * mm, rad = 9 * mm;
  const rr = (x: number, y: number, w: number, h: number, r: number) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
  rr(px, py, pw, ph, rad);
  g.fillStyle = '#f4c20a';
  g.fill();
  // slight shading so it does not look printed flat
  const sh = g.createLinearGradient(0, py, 0, py + ph);
  sh.addColorStop(0, 'rgba(255,255,255,0.16)'); sh.addColorStop(0.5, 'rgba(255,255,255,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.12)');
  g.fillStyle = sh;
  g.fill();
  g.save();
  rr(px, py, pw, ph, rad);
  g.clip();
  // blue band on the left
  const bw = 44 * mm;
  g.fillStyle = '#1747b0';
  g.fillRect(px, py, bw, ph);
  g.restore();
  g.lineWidth = 2.4 * mm;
  g.strokeStyle = '#141414';
  rr(px + 1.2 * mm, py + 1.2 * mm, pw - 2.4 * mm, ph - 2.4 * mm, rad - mm);
  g.stroke();
  // "IL" in the band
  g.strokeStyle = '#ffffff';
  drawText(g, 'IL', px + bw / 2, py + ph - 30 * mm, 20 * mm, 3.6 * mm, 5 * mm);
  // the digits: 78 mm tall, bold even strokes, sized to fill the yellow field
  g.strokeStyle = '#0b0b0b';
  const field = pw - bw - 26 * mm;
  const hgt = 78 * mm, gap = 10.5 * mm;
  const natural = textWidth(text, hgt, gap);
  const k = Math.min(1, field / natural);
  drawText(g, text, px + bw + (pw - bw) / 2, py + ph / 2 - (hgt * k) / 2, hgt * k, 14.5 * mm * k, gap * k);
  // frame line under the plate
  g.fillStyle = '#e9e9e9';
  g.font = `600 ${11.5 * mm}px "Helvetica Neue", Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.letterSpacing = `${1.4 * mm}px`;
  g.fillText('DARB ROYALE  \u2014  DARB CITY  \u2014  DARB ISLAND', W / 2, py + ph + 18.5 * mm);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.flipY = false; // glTF texture coordinates start at the top of the image
  return t;
}

/** The small "RS" plaque on the grille: 100 x 32 mm in the model. */
export function badgeTexture(): THREE.CanvasTexture {
  const W = 400, H = 128;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#050506';
  g.fillRect(0, 0, W, H);
  g.setTransform(1, 0, -0.22, 1, 30, 0); // italic
  // red mark
  g.strokeStyle = '#d3121c';
  g.lineWidth = 20; g.lineJoin = 'miter'; g.lineCap = 'butt';
  g.beginPath(); g.moveTo(34, 26); g.lineTo(64, 100); g.lineTo(104, 26); g.stroke();
  g.strokeStyle = '#d9dde2';
  drawText(g, 'RS', 238, 24, 80, 17, 22);
  g.setTransform(1, 0, 0, 1, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.flipY = false;
  return t;
}

/** Stroke glyphs in a box `h` tall and (mostly) 0.6 h wide: the digits, a separator, and the few letters used. */
const TAU = Math.PI * 2;
const GLYPHS: Record<string, (g: CanvasRenderingContext2D, w: number, h: number) => void> = {
  '0': (g, w, h) => { g.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, TAU); },
  '1': (g, w, h) => { g.moveTo(0, h * 0.24); g.lineTo(w * 0.7, 0); g.lineTo(w * 0.7, h); },
  '2': (g, w, h) => { g.moveTo(0, h * 0.25); g.bezierCurveTo(0, -h * 0.07, w, -h * 0.07, w, h * 0.27); g.bezierCurveTo(w, h * 0.52, w * 0.3, h * 0.7, 0, h); g.lineTo(w, h); },
  '3': (g, w, h) => {
    g.moveTo(0, h * 0.13); g.bezierCurveTo(w * 0.3, -h * 0.06, w, -h * 0.05, w, h * 0.25); g.bezierCurveTo(w, h * 0.45, w * 0.65, h * 0.48, w * 0.32, h * 0.48);
    g.bezierCurveTo(w * 0.7, h * 0.48, w, h * 0.53, w, h * 0.74); g.bezierCurveTo(w, h * 1.05, w * 0.25, h * 1.06, 0, h * 0.86);
  },
  '4': (g, w, h) => { g.moveTo(w * 0.76, h); g.lineTo(w * 0.76, 0); g.lineTo(0, h * 0.7); g.lineTo(w, h * 0.7); },
  '5': (g, w, h) => { g.moveTo(w * 0.94, 0); g.lineTo(w * 0.12, 0); g.lineTo(w * 0.06, h * 0.45); g.bezierCurveTo(w * 0.45, h * 0.3, w, h * 0.36, w, h * 0.68); g.bezierCurveTo(w, h * 1.05, w * 0.22, h * 1.08, 0, h * 0.84); },
  '6': (g, w, h) => { g.moveTo(w * 0.9, h * 0.08); g.bezierCurveTo(w * 0.3, -h * 0.07, 0, h * 0.3, 0, h * 0.68); g.moveTo(w, h * 0.69); g.ellipse(w / 2, h * 0.69, w / 2, h * 0.31, 0, 0, TAU); },
  '7': (g, w, h) => { g.moveTo(0, 0); g.lineTo(w, 0); g.lineTo(w * 0.36, h); },
  '8': (g, w, h) => { g.moveTo(w * 0.92, h * 0.25); g.ellipse(w / 2, h * 0.25, w * 0.42, h * 0.25, 0, 0, TAU); g.moveTo(w, h * 0.74); g.ellipse(w / 2, h * 0.74, w / 2, h * 0.26, 0, 0, TAU); },
  '9': (g, w, h) => { g.moveTo(w, h * 0.31); g.ellipse(w / 2, h * 0.31, w / 2, h * 0.31, 0, 0, TAU); g.moveTo(w, h * 0.32); g.bezierCurveTo(w, h * 0.7, w * 0.7, h * 1.07, w * 0.1, h * 0.92); },
  '-': (g, w, h) => { g.moveTo(0, h * 0.5); g.lineTo(w, h * 0.5); },
  D: (g, w, h) => { g.moveTo(0, 0); g.lineTo(0, h); g.lineTo(w * 0.42, h); g.bezierCurveTo(w * 1.2, h, w * 1.2, 0, w * 0.42, 0); g.closePath(); },
  A: (g, w, h) => { g.moveTo(0, h); g.lineTo(w / 2, 0); g.lineTo(w, h); g.moveTo(w * 0.2, h * 0.66); g.lineTo(w * 0.8, h * 0.66); },
  R: (g, w, h) => { g.moveTo(0, h); g.lineTo(0, 0); g.lineTo(w * 0.55, 0); g.bezierCurveTo(w * 1.15, 0, w * 1.15, h * 0.52, w * 0.55, h * 0.52); g.lineTo(0, h * 0.52); g.moveTo(w * 0.5, h * 0.52); g.lineTo(w, h); },
  B: (g, w, h) => {
    g.moveTo(0, 0); g.lineTo(0, h); g.lineTo(w * 0.58, h); g.bezierCurveTo(w * 1.18, h, w * 1.18, h * 0.48, w * 0.55, h * 0.48); g.lineTo(0, h * 0.48);
    g.moveTo(w * 0.55, h * 0.48); g.bezierCurveTo(w * 1.08, h * 0.48, w * 1.08, 0, w * 0.52, 0); g.lineTo(0, 0);
  },
  I: (g, w, h) => { g.moveTo(w / 2, 0); g.lineTo(w / 2, h); },
  L: (g, w, h) => { g.moveTo(0, 0); g.lineTo(0, h); g.lineTo(w, h); },
  S: (g, w, h) => { g.moveTo(w, h * 0.16); g.bezierCurveTo(w * 0.8, -h * 0.06, 0, -h * 0.06, 0, h * 0.26); g.bezierCurveTo(0, h * 0.56, w, h * 0.42, w, h * 0.74); g.bezierCurveTo(w, h * 1.06, w * 0.15, h * 1.06, 0, h * 0.84); },
};

const glyphWidth = (ch: string, h: number) => (ch === 'I' ? h * 0.12 : ch === '-' ? h * 0.17 : ch === '1' ? h * 0.42 : ch === 'L' ? h * 0.5 : h * 0.6);
const textWidth = (text: string, h: number, gap: number) => [...text].reduce((s, ch) => s + glyphWidth(ch, h), 0) + gap * (text.length - 1);

function drawText(g: CanvasRenderingContext2D, text: string, cx: number, top: number, h: number, stroke: number, gap: number) {
  let x = cx - textWidth(text, h, gap) / 2;
  g.lineWidth = stroke;
  g.lineJoin = 'round';
  g.lineCap = 'butt';
  for (const ch of text) {
    const w = glyphWidth(ch, h);
    g.save();
    g.translate(x, top);
    g.beginPath();
    GLYPHS[ch]?.(g, w, h);
    g.stroke();
    g.restore();
    x += w + gap;
  }
}
