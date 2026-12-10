// Fast-forward whole matches and report how the bots behave: node tests/match-sim.mjs [matches] [seed]
import { launch, openGame } from './lib.mjs';
const matches = Number(process.argv[2] || 1);
const seed = Number(process.argv[3] || 11);
const { browser, page, errors } = await launch();
await openGame(page, '?test=1');
const res = await page.evaluate(async ({ matches, seed }) => {
  const g = window.__DARB__.game;
  const out = [];
  for (let n = 0; n < matches; n++) {
    g.rng.seed(seed + n * 7);
    const kills = [];
    const tStart = g.time;
    const off = g.events.on('kill', (e) => e.victim !== g.player && kills.push({ t: +(g.time - tStart).toFixed(0), v: e.victim.name, a: e.attacker ? e.attacker.name : null, c: e.cause, w: e.weapon }));
    g.invulnerable = false;
    g.match.start();
    // take the human out immediately so this run only measures bot-versus-bot behaviour
    g.combat.damage(g.player, 9999, null, { cause: 'water' });
    const timeline = [];
    let landedAt = null, armedAt = null;
    const t0 = performance.now();
    for (let s = 0; s < 420; s += 5) {
      g.fastForward(5);
      const bots = g.match.bots;
      const alive = bots.filter((b) => b.alive);
      if (landedAt === null && bots.every((b) => !b.dropping)) landedAt = s + 5;
      if (armedAt === null && alive.length && alive.every((b) => b.weapon)) armedAt = s + 5;
      const states = {};
      for (const b of alive) states[b.state] = (states[b.state] || 0) + 1;
      const outside = alive.filter((b) => g.zone.outside(b.pos)).length;
      timeline.push(`${s + 5}s alive=${alive.length} out=${outside} zone=${g.zone.stage}/${g.zone.state}/r${g.zone.radius.toFixed(0)} ${JSON.stringify(states)}`);
      if (alive.length <= 0) break;
      if (alive.length === 1 && s > 60) { g.fastForward(3); break; }
    }
    off();
    const bots = g.match.bots;
    out.push({
      wallMs: Math.round(performance.now() - t0), simSeconds: +g.time.toFixed(0), landedAt, armedAt,
      phase: g.phase, alive: bots.filter((b) => b.alive).map((b) => b.name),
      causes: kills.reduce((m, k) => { m[k.c] = (m[k.c] || 0) + 1; return m; }, {}),
      weapons: kills.reduce((m, k) => { if (k.c === 'weapon') m[k.w] = (m[k.w] || 0) + 1; return m; }, {}),
      kills: kills.map((k) => `${k.t}s ${k.a ?? '-'} > ${k.v} (${k.c === 'weapon' ? k.w : k.c})`),
      topKillers: bots.map((b) => `${b.name}[${b.persona} ${b.skill.toFixed(2)}]=${b.kills}`).join(' '),
      timeline,
      nav: { walkable: g.nav.walkable, buildMs: g.nav.buildMs },
      cachesOpened: g.loot.caches.filter((c) => c.opened).length + '/' + g.loot.caches.length,
    });
  }
  return out;
}, { matches, seed });
for (const r of res) {
  console.log(`--- match: ${r.simSeconds}s simulated in ${r.wallMs} ms wall; landed ${r.landedAt}s, all armed ${r.armedAt}s; survivors: ${r.alive.join(',') || 'none'}; caches ${r.cachesOpened}; nav ${JSON.stringify(r.nav)}`);
  console.log('causes', JSON.stringify(r.causes), 'weapons', JSON.stringify(r.weapons));
  console.log(r.topKillers);
  console.log(r.kills.join('\n'));
  console.log(r.timeline.filter((_, i) => i % 3 === 0).join('\n'));
}
if (errors.length) console.log('ERRORS:', errors.slice(0, 10).join('\n'));
await browser.close();
