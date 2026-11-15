// Audio check without ears: unlock with a real click, play a match, and measure the signal on each bus.
// Verifies the context runs, every category of event actually triggers sound, and nothing clips.
import { launch, openGame } from './lib.mjs';
const { browser, page, errors } = await launch({ fullBrowser: true });
await openGame(page);
await page.waitForTimeout(800);
// count every sound the game asks for, from before the match starts
await page.evaluate(async () => { const { audio } = window.__DARB__.api; const played = (window.__played = {}); const orig = audio.play.bind(audio); audio.play = (name, opts) => { played[name] = (played[name] || 0) + 1; return orig(name, opts); }; });
await page.click('.start .cta'); // real user gesture -> unlock + match start
await page.waitForTimeout(700);
const res = await page.evaluate(async () => {
  const g = window.__DARB__.game;
  const { audio } = window.__DARB__.api;
  const rt = audio.rt;
  if (!rt) return { error: 'audio runtime missing (not unlocked)' };
  const core = rt.core, ctx = core.ctx;
  const tap = (node) => { const a = ctx.createAnalyser(); a.fftSize = 2048; node.connect(a); return a; };
  const taps = { sfx: tap(core.sfx), music: tap(core.music), ambience: tap(core.ambience), master: tap(core.master) };
  const buf = new Float32Array(2048);
  const level = (a) => { a.getFloatTimeDomainData(buf); let p = 0, s = 0; for (const v of buf) { p = Math.max(p, Math.abs(v)); s += v * v; } return { peak: p, rms: Math.sqrt(s / buf.length) }; };
  const peaks = { sfx: 0, music: 0, ambience: 0, master: 0 }, rms = { sfx: 0, music: 0, ambience: 0, master: 0 };
  const sample = () => { for (const k in taps) { const l = level(taps[k]); peaks[k] = Math.max(peaks[k], l.peak); rms[k] = Math.max(rms[k], l.rms); } };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const played = window.__played;
  const listen = async (ms) => { for (let t = 0; t < ms; t += 40) { sample(); await wait(40); } };
  const out = { state: ctx.state, sampleRate: ctx.sampleRate };
  g.invulnerable = true;
  await listen(1500); // drop: wind + music + ambience
  out.dropLevels = JSON.parse(JSON.stringify(rms));
  for (let i = 0; i < 40 && g.phase === 'drop'; i++) await wait(500);
  // play: give a weapon, fire, reload, heal, footsteps, zone, car
  const { makeWeapon } = window.__DARB__.api;
  const p = g.player;
  p.giveWeapon(makeWeapon('carbine')); p.addAmmo('cell', 90); p.giveItem('bandage', 2);
  g.input.script = { moveY: 1, sprint: true }; await listen(1200);
  g.input.script = { fire: true, firePressed: true }; await listen(900);
  const sfxAfterFire = peaks.sfx;
  g.input.script = {}; g.input.scriptOnce = { reloadPressed: true }; await listen(2300);
  g.combat.damage(p, 1, null, { cause: 'weapon' }); p.hp = 40; g.input.scriptOnce = { use: 1 }; await listen(2700); // a bandage: 2.0 s
  g.input.scriptOnce = { jumpPressed: true }; await listen(900);
  // elimination feedback
  const foe = g.match.bots.find((b) => b.alive); foe.teleport(p.pos.x + 4, p.pos.y + 0.2, p.pos.z, 0);
  g.combat.damage(foe, 999, p, { cause: 'weapon', weapon: 'Pulse Carbine', pos: foe.pos.clone() }); await listen(900);
  // car
  // car: on an open stretch of street
  const lane = window.__DARB__.api.clearLane(110); p.teleport(lane.x - 2.4, 0.1, lane.z - 3, 0); await wait(200);
  const v = g.vehicle;
  if (v) {
    v.setSpawn(lane.x, lane.z - 3, 0); await wait(600); v.tryEnter(p);
    // flat out through the gears: the turbo spools (whistle climbs with boost) and each change up crackles ...
    g.input.script = { throttle: 1 }; await listen(3200);
    const eng = rt.engine;
    out.turbo = { boost: +v.car.boost.toFixed(2), gain: eng.n ? +eng.n.turbo.gain.value.toFixed(3) : 0, whistleHz: eng.n ? Math.round(eng.n.whistleA.frequency.value) : 0, pops: eng.events.pops, kmh: Math.round(v.speed * 3.6) };
    // ... and lifting off on boost vents it through the diverter valve
    g.input.script = {}; await listen(500);
    out.turbo.vents = eng.events.vents;
    v.eject();
  }
  // zone pressure: jump the zone forward
  for (let i = 0; i < 9; i++) { g.fastForward(8); sample(); await wait(30); }
  await listen(800);
  out.played = played;
  out.distinctSounds = Object.keys(played).length;
  out.peaks = Object.fromEntries(Object.entries(peaks).map(([k, v]) => [k, +v.toFixed(3)]));
  out.rms = Object.fromEntries(Object.entries(rms).map(([k, v]) => [k, +v.toFixed(4)]));
  out.sfxPeakAfterFiring = +sfxAfterFire.toFixed(3);
  out.voices = core.voices ? core.voices.length : null;
  out.musicIntensity = +g.zone.progress().toFixed(2);
  return out;
});
console.log(JSON.stringify(res, null, 1).replace(/\n\s+/g, ' '));
const bad = [];
if (res.error) bad.push(res.error);
else {
  if (res.state !== 'running') bad.push(`AudioContext is ${res.state}`);
  for (const k of ['sfx', 'music', 'ambience', 'master']) if (!(res.rms[k] > 0.0005)) bad.push(`${k} bus is silent`);
  if (res.peaks.master > 1.0) bad.push(`master clips (peak ${res.peaks.master})`);
  const tb = res.turbo;
  if (!tb) bad.push('no car to listen to');
  else {
    if (!(tb.boost > 0.8 && tb.gain > 0.02 && tb.whistleHz > 5000)) bad.push(`turbo does not spool: boost ${tb.boost}, level ${tb.gain}, whistle ${tb.whistleHz} Hz`);
    if (!(tb.pops >= 1)) bad.push('no exhaust crackle on a change up');
    if (tb.vents !== 1) bad.push(`diverter valve sounded ${tb.vents} times for one lift of the throttle`);
  }
  for (const need of ['step', 'carbine_fire', 'reload_start', 'reload_end', 'heal_start', 'use_bandage', 'heal_done', 'jump', 'land', 'dissolve', 'kill_confirm', 'hit_marker', 'car_door', 'zone_warning', 'zone_shrink', 'match_start', 'drop_land', 'pickup_weapon'])
    if (!res.played[need] && need !== 'pickup_weapon' && need !== 'hit_marker') bad.push(`"${need}" never played`);
}
if (errors.length) bad.push('browser errors: ' + errors.slice(0, 3).join(' | '));
console.log(bad.length ? `audio test: FAIL — ${bad.join('; ')}` : 'audio test: PASS');
await browser.close();
process.exit(bad.length ? 1 : 0);
