// Downloads the CC0 PBR texture sets used by the game from ambientCG and writes
// public/textures/<name>/{color,normal,rough}.jpg at 1024x1024.
// Needs curl, unzip and macOS sips. Uses cjpeg/djpeg (libjpeg-turbo) when installed,
// which gives much smaller files than sips at the same quality.
// Usage: node scripts/fetch-textures.mjs [name ...]     Credits: artifacts/texture-credits.md
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MATERIALS = {
  asphalt: 'Asphalt031',
  paving: 'PavingStones128',
  concrete: 'Concrete046',
  brick: 'Bricks101',
  plaster: 'Plaster001',
  metal_plates: 'MetalPlates001',
  corrugated: 'CorrugatedSteel005',
  wood_planks: 'Planks040',
  tiles: 'Tiles107',
  marble: 'Marble012',
  grass: 'Grass004',
  rust: 'PaintedMetal012',
  fabric: 'Fabric066',
  rock: 'Rock030',
};
// Output file -> map suffix inside the ambientCG archive (NormalGL = OpenGL convention).
const MAPS = { color: 'Color', normal: 'NormalGL', rough: 'Roughness' };
const SIZE = 1024;
const MAX_BYTES = 700 * 1024;
const QUALITIES = [85, 80, 75, 70, 62, 55, 48, 40];
const BIG = { maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] };

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outRoot = join(root, 'public', 'textures');
const tmpRoot = process.env.TEX_TMP || tmpdir();
mkdirSync(tmpRoot, { recursive: true });

const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const has = (cmd) => {
  try {
    run('which', [cmd]);
    return true;
  } catch {
    return false;
  }
};
const turbo = has('cjpeg') && has('djpeg');

function dims(file) {
  const out = run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file]);
  return [Number(/pixelWidth: (\d+)/.exec(out)?.[1]), Number(/pixelHeight: (\d+)/.exec(out)?.[1])];
}

// Re-encode src to a SIZE x SIZE JPEG at dst, returning a short description of the settings used.
function encode(src, dst, file, work) {
  const [w, h] = dims(src);
  if (w !== SIZE || h !== SIZE) {
    const resized = join(work, `${file}-resized.jpg`);
    run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '100', '-z', String(SIZE), String(SIZE), src, '--out', resized]);
    src = resized;
  }
  if (!turbo) {
    for (const q of QUALITIES) {
      run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(q), src, '--out', dst]);
      if (statSync(dst).size <= MAX_BYTES) return `sips q${q}`;
    }
    return 'sips, over size limit';
  }
  const pixels = execFileSync('djpeg', [src], BIG);
  // Normal maps keep full chroma when that fits the budget; everything else uses 4:2:0.
  const attempts = [];
  if (file === 'normal') attempts.push([QUALITIES[0], '1x1']);
  for (const q of QUALITIES) attempts.push([q, '2x2']);
  for (const [q, sample] of attempts) {
    const jpg = execFileSync('cjpeg', ['-quality', String(q), '-optimize', '-progressive', '-sample', sample], { ...BIG, input: pixels });
    writeFileSync(dst, jpg);
    if (jpg.length <= MAX_BYTES) return `q${q} ${sample === '1x1' ? '4:4:4' : '4:2:0'}`;
  }
  return 'over size limit';
}

const wanted = process.argv.slice(2);
const names = wanted.length ? wanted : Object.keys(MATERIALS);
let failed = 0;

for (const name of names) {
  const id = MATERIALS[name];
  if (!id) {
    console.error(`${name}: unknown material`);
    failed++;
    continue;
  }
  try {
    // Each archive gets its own fresh directory; only the three JPGs are extracted.
    const work = mkdtempSync(join(tmpRoot, `${name}-`));
    const zip = join(work, 'set.zip');
    const base = `${id}_1K-JPG`;
    run('curl', ['-sS', '-L', '--fail', '-A', 'curl/8', '-o', zip, `https://ambientcg.com/get?file=${base}.zip`]);
    const members = Object.values(MAPS).map((suffix) => `${base}_${suffix}.jpg`);
    run('unzip', ['-q', '-o', '-j', zip, ...members, '-d', join(work, 'x')]);

    const outDir = join(outRoot, name);
    mkdirSync(outDir, { recursive: true });
    const report = [];
    for (const [file, suffix] of Object.entries(MAPS)) {
      const dst = join(outDir, `${file}.jpg`);
      const how = encode(join(work, 'x', `${base}_${suffix}.jpg`), dst, file, work);
      report.push(`${file} ${Math.round(statSync(dst).size / 1024)}K (${how})`);
    }
    console.log(`${name} <- ${id}: ${report.join(', ')}`);
  } catch (err) {
    failed++;
    console.error(`${name} <- ${id}: FAILED ${err.stderr?.toString().trim() || err.message}`);
  }
}
process.exit(failed ? 1 : 0);
