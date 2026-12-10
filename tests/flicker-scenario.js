// In-page half of tests/flicker-test.mjs: scenario setup, frame capture and the black-patch detectors.
(function () {
  const D = window.__DARB__;
  const g = D.game;
  // analysis resolution: the canvas scaled to 960 px wide
  const W = 960, H = Math.round((960 * g.canvas.height) / g.canvas.width);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d', { willReadFrequently: true });

  /** Switch rendering features off by name (used to bisect the cause of a flicker). */
  window.flickerSetup = (off) => {
    const e = g.engine;
    const has = (n) => off.includes(n);
    if (has('bloom')) e.bloom.intensity = 0;
    if (has('grade')) { e.grade.u('uGrain').value = 0; e.grade.u('uVignette').value = 0; }
    if (has('msaa')) e.composer.multisampling = 0;
    if (has('shadows')) { e.renderer.shadowMap.enabled = false; g.sky.moon.castShadow = false; }
    if (has('rain')) { g.weather.amount = 0; g.rainAmount = 0; }
    if (has('mist')) g.weather.mist.visible = false;
    if (has('water')) g.water.mesh.visible = false;
    if (has('env')) e.scene.environment = null;
    if (has('hemi')) g.sky.hemi.visible = false;
    if (has('lights')) g.lights.setCount(0);
    if (has('sky')) g.sky.mesh.visible = false;
    window.__flickerOff = off;
    return off;
  };

  const SCENES = {
    async street() {
      await D.hooks.setState('active-play');
      const lane = D.api.clearLane(70);
      g.spawnPlayerAt(lane.x, 0.2, lane.z - 2, 0);
      g.fastForward(0.4);
      return (f) => { g.input.script = { moveY: 1, sprint: true }; g.cam.yaw = Math.sin(f / 110) * 0.9; g.cam.pitch = -0.1 + Math.sin(f / 37) * 0.12; };
    },
    async interior() {
      await D.hooks.setState('active-play');
      const b = g.district.buildings[0];
      const d = b.doors[0];
      const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
      const dx = cx - d.x, dz = cz - d.z, l = Math.hypot(dx, dz) || 1;
      const yaw = Math.atan2(-dx, -dz);
      g.spawnPlayerAt(d.x - (dx / l) * 2.5, d.y + 0.2, d.z - (dz / l) * 2.5, yaw);
      g.fastForward(0.4);
      return (f) => { g.input.script = { moveY: f < 150 ? 1 : 0 }; g.cam.yaw = yaw + Math.sin(f / 120) * 1.4; g.cam.pitch = -0.05 + Math.sin(f / 31) * 0.2; };
    },
    async rain() {
      await D.hooks.setState('active-play');
      if (!(window.__flickerOff || []).includes('rain')) g.weather.amount = 1;
      const lane = D.api.clearLane(70);
      g.spawnPlayerAt(lane.x, 0.2, lane.z - 30, 0);
      g.fastForward(0.4);
      return (f) => { g.input.script = { moveY: 1, moveX: Math.sin(f / 20) }; g.cam.yaw = f / 150; g.cam.pitch = 0.1 + Math.sin(f / 45) * 0.25; };
    },
    async car() {
      await D.hooks.setState('active-play');
      const lane = D.api.clearLane(120);
      const v = g.vehicle, p = g.player;
      v.setSpawn(lane.x, lane.z - 3, 0);
      g.fastForward(1.2);
      p.teleport(lane.x - 2.4, 0.1, lane.z - 3, 0);
      g.fastForward(0.2);
      v.tryEnter(p);
      g.fastForward(0.3);
      return (f) => { g.input.script = { throttle: f < 200 ? 1 : -1, steer: f > 120 && f < 150 ? 0.3 : 0 }; };
    },
    async combat() {
      await D.hooks.setState('active-play');
      const p = g.player;
      const lane = D.api.clearLane(70);
      g.spawnPlayerAt(lane.x, 0.2, lane.z - 2, 0);
      p.giveWeapon(D.api.makeWeapon('carbine'));
      p.addAmmo('cell', 400);
      const foe = g.match.bots.find((b) => b.alive);
      if (foe) foe.teleport(lane.x + 1.5, 0.2, lane.z - 16, Math.PI);
      g.fastForward(0.4);
      return (f) => { g.input.script = { fire: f % 90 < 60, aim: f > 120, moveX: Math.sin(f / 25) * 0.8 }; g.cam.yaw = Math.sin(f / 45) * 0.25; g.cam.pitch = -0.02; };
    },
    /** Sprint through many places for 24 frames each: wide coverage of geometry and view angles. */
    async sweep() {
      await D.hooks.setState('active-play');
      let k = -1, yaw0 = 0;
      return (f) => {
        if (f % 24 === 0) {
          k++;
          for (let tries = 0; tries < 20; tries++) {
            const pt = g.nav.randomPoint(g.rng, 0, 0, 120);
            if (!pt) continue;
            g.spawnPlayerAt(pt.x, pt.y + 0.1, pt.z, 0);
            break;
          }
          g.fastForward(0.2);
          yaw0 = k * 1.3;
        }
        g.cam.yaw = yaw0 + (f % 24) * 0.012; g.cam.pitch = -0.3 + (k % 5) * 0.12;
        g.input.script = { moveY: 1, sprint: true };
        return f % 24 === 0; // a camera cut: restart the frame history
      };
    },
  };

  // ---- detector 1: sudden black patches in the recorded frames
  // A cell (8 px of the 960 px frame) blinks when it is black in frame N but was lit in N-1 and is lit again in N+1.
  // A black patch is a solid square of blinking cells at least PATCH cells on a side: moving silhouettes and tracers
  // make thin streaks of such cells, the bloom failure makes blocks hundreds of pixels across.
  const CELL = 8, cw = Math.floor(W / CELL), ch = Math.floor(H / CELL);
  // Levels measured on an injected failure: inside the block cells average 3.5-7.5 (film grain keeps them off zero,
  // with single-pixel peaks up to 20); the same cells averaged 20-90 one frame earlier.
  // PATCH: the failure enters the bloom chain's coarsest level (1/128 resolution), so its block can never be small:
  // 230+ px of the 960 px frame when injected. A dark pillar sliding past the camera in one frame makes 40 px strips.
  const BLACK_MEAN = 9, BLACK_PEAK = 28, LIT = 16, PATCH = 10;
  function cellStats(l) {
    const max = new Uint8Array(cw * ch), mean = new Float32Array(cw * ch);
    for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
      let m = 0, s = 0;
      for (let y = cy * CELL; y < cy * CELL + CELL; y++) { const r = y * W; for (let x = cx * CELL; x < cx * CELL + CELL; x++) { const v = l[r + x]; if (v > m) m = v; s += v; } }
      max[cy * cw + cx] = m; mean[cy * cw + cx] = s / (CELL * CELL);
    }
    return { max, mean };
  }
  function findPatch(a, b, c) {
    // side[k] = largest solid square of blinking cells whose bottom-right corner is cell k
    const side = new Uint16Array(cw * ch);
    let cells = 0, best = 0, at = null;
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const k = y * cw + x;
      if (!(b.mean[k] <= BLACK_MEAN && b.max[k] <= BLACK_PEAK && a.mean[k] >= LIT && c.mean[k] >= LIT)) continue;
      cells++;
      const s = x && y ? 1 + Math.min(side[k - 1], side[k - cw], side[k - cw - 1]) : 1;
      side[k] = s;
      if (s > best) { best = s; at = [(x - s + 1) * CELL, (y - s + 1) * CELL]; }
    }
    return { cells, squareCells: best, at, sizePx: best * CELL };
  }

  // ---- detector 2: non-finite texels in the HDR scene buffer (what the bloom blur turns into black blocks)
  let probeBuf = null;
  function probeHdr() {
    const rt = g.engine.composer.inputBuffer;
    const w = rt.width, h = rt.height;
    if (!probeBuf || probeBuf.length !== w * h * 4) probeBuf = new Uint16Array(w * h * 4);
    g.engine.renderer.readRenderTargetPixels(rt, 0, 0, w, h, probeBuf);
    let bad = 0; const at = [];
    for (let i = 0; i < probeBuf.length; i += 4) {
      if ((probeBuf[i] & 0x7c00) === 0x7c00 || (probeBuf[i + 1] & 0x7c00) === 0x7c00 || (probeBuf[i + 2] & 0x7c00) === 0x7c00) {
        bad++;
        if (at.length < 3) at.push([(i / 4) % w, h - 1 - (((i / 4) / w) | 0)]);
      }
    }
    return { bad, at, w, h };
  }
  window.flickerProbe = probeHdr;

  // ---- detector 3: geometry that will produce such texels sooner or later
  /** Zero-length or NaN vertex normals make NaN pixels (see repairDegenerateNormals in src/world/kit.ts). */
  window.flickerGeometryAudit = () => {
    const bad = []; let meshes = 0;
    g.engine.scene.traverse((m) => {
      if (!m.isMesh || !m.geometry || !m.geometry.attributes.normal || m.material.flatShading) return;
      meshes++;
      const n = m.geometry.attributes.normal; let zero = 0;
      for (let i = 0; i < n.count; i++) { const l = Math.hypot(n.getX(i), n.getY(i), n.getZ(i)); if (!(l > 1e-6)) zero++; }
      if (zero) bad.push({ mesh: m.name || m.type, material: m.material.name, zeroNormals: zero });
    });
    return { meshes, bad };
  };

  /**
   * Self-check helper: a small lit quad in front of the camera whose vertex normals are zero-length, i.e. the same
   * defect the district meshes had. It must turn into a NaN texel and a black block, or the detectors are blind.
   */
  let poison = null;
  function setPoison(on) {
    if (on && !poison) {
      let lit = null;
      g.worldRoot.traverse((m) => { if (!lit && m.isMesh && m.material.isMeshStandardMaterial && !m.material.transparent && !m.isInstancedMesh) lit = m; });
      const Plane = g.water.mesh.geometry.constructor;
      const geo = new Plane(0.02, 0.02);
      geo.attributes.normal.array.fill(0);
      poison = new lit.constructor(geo, lit.material);
      poison.position.set(0.05, 0.02, -0.5);
      poison.frustumCulled = false;
      g.engine.camera.add(poison);
    }
    if (poison) poison.visible = on;
    if (poison && !on) { poison.removeFromParent(); poison.geometry.dispose(); poison = null; }
  }

  /**
   * Render `frames` consecutive frames of a scene at a fixed 1/60 s step and scan every one.
   * opts: { save: keep every frame, poisonAt: frame number on which to inject a NaN quad (self-check) }
   */
  window.flickerRun = async (scene, frames, opts = {}) => {
    g.stop();
    g.skipRender = false;
    const drive = await SCENES[scene]();
    const hist = []; // last three frames: { stats, pixels, f }
    const events = [], probes = [], images = [];
    let meanLuma = 0;
    const grab = () => {
      ctx.drawImage(g.canvas, 0, 0, W, H);
      const d = ctx.getImageData(0, 0, W, H).data;
      const l = new Uint8Array(W * H);
      let s = 0;
      for (let i = 0, j = 0; i < l.length; i++, j += 4) { const v = (d[j] * 54 + d[j + 1] * 183 + d[j + 2] * 19) >> 8; l[i] = v; s += v; }
      meanLuma += s / l.length / frames;
      return l;
    };
    const pad = (n) => String(n).padStart(4, '0');
    for (let f = 0; f < frames; f++) {
      const cut = drive(f);
      if (cut) hist.length = 0;
      if (opts.poisonAt !== undefined) setPoison(f === opts.poisonAt);
      g.frame(1 / 60);
      const pr = probeHdr();
      if (pr.bad) probes.push({ frame: f, texels: pr.bad, at: pr.at, buffer: [pr.w, pr.h] });
      hist.push({ stats: cellStats(grab()), pixels: ctx.getImageData(0, 0, W, H), f });
      if (opts.save) images.push([`all-${pad(f)}`, cv.toDataURL('image/jpeg', 0.85)]);
      if (hist.length > 3) hist.shift();
      if (hist.length === 3) {
        const r = findPatch(hist[0].stats, hist[1].stats, hist[2].stats);
        if (r.squareCells >= PATCH) {
          events.push({ frame: f - 1, ...r });
          if (events.length <= 4) ['0-before', '1-BLACK', '2-after'].forEach((tag, i) => { ctx.putImageData(hist[i].pixels, 0, 0); images.push([`f${pad(f - 1)}-${tag}`, cv.toDataURL('image/jpeg', 0.85)]); });
        }
      }
    }
    setPoison(false);
    g.input.script = null;
    return { frames, events, probes, images, meanLuma: +meanLuma.toFixed(1), analysed: [W, H], canvas: [g.canvas.width, g.canvas.height] };
  };
})();
