// Final check for the "my world" pass: for every project (and the two room projects) capture its lit sign from the
// street, its main interior screen and its plaque, in the full district, and report what each display shows.
//   node tests/project-shots.mjs      -> artifacts/shots/final/<id>-{outside,screen,plaque}.png + a summary
import { mkdirSync } from 'node:fs';
import { launch, openGame } from './lib.mjs';
mkdirSync('artifacts/shots/final', { recursive: true });
const { browser, page, errors } = await launch({ width: 1280, height: 800 });
await openGame(page);
await page.waitForTimeout(800);
const targets = await page.evaluate(() => {
  const D = window.__DARB__, g = D.game; D.menus.show(null); g.hud.setVisible(false); g.player.rig.setVisible(false); g.sandbox = true;
  const V = g.player.pos.constructor;
  // every lit image panel in the level, grouped by the image it shows
  const panels = [];
  g.worldRoot.traverse((o) => {
    if (!o.isMesh || !o.material || !o.material.name || !/^(image|logo):/.test(o.material.name)) return;
    const img = o.material.name.replace(/^(image|logo):/, '').split('|')[0];
    const pos = o.geometry.getAttribute('position'), nor = o.geometry.getAttribute('normal');
    for (let i = 0; i + 3 < pos.count; i += 4) { // one quad per display
      const c = new V(), n = new V(nor.getX(i), nor.getY(i), nor.getZ(i));
      let w = 0;
      for (let k = 0; k < 4; k++) c.add(new V(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)).multiplyScalar(0.25));
      for (let k = 1; k < 4; k++) w = Math.max(w, new V(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)).distanceTo(new V(pos.getX(i), pos.getY(i), pos.getZ(i))));
      panels.push({ img, c: c.toArray(), n: n.toArray(), size: w, owner: o.name.split(':')[0] });
    }
  });
  const all = g.district.buildings.flatMap((b) => [{ p: b.project, b }, ...(b.project.rooms || []).map((r) => ({ p: r, b }))]);
  const out = [];
  for (const { p, b } of all) {
    const inB = (q) => q.owner === b.name;
    const pick = (img, biggest = true) => panels.filter((q) => q.img === img && inB(q)).sort((x, y) => (biggest ? y.size - x.size : x.size - y.size))[0] || null;
    out.push({ id: p.id, name: p.name, building: b.name, sign: pick(p.images.sign), screen: pick(p.images.screens[0]), plaque: pick(p.images.plaque),
      counts: { screens: panels.filter((q) => inB(q) && p.images.screens.includes(q.img)).length, plaques: panels.filter((q) => inB(q) && q.img === p.images.plaque).length, signs: panels.filter((q) => inB(q) && q.img === p.images.sign).length },
      foreign: [...new Set(panels.filter((q) => inB(q) && !q.img.includes(`/${b.project.id}/`) && !(b.project.rooms || []).some((r) => q.img.includes(`/${r.id}/`))).map((q) => q.img))] });
  }
  const everywhere = [...new Set(panels.map((q) => q.img.split('/')[1]))].sort();
  return { out, everywhere, total: panels.length };
});
const shoot = async (name, t, dist, up = 0) => {
  if (!t) return false;
  const pos = [t.c[0] + t.n[0] * dist, Math.max(1.5, t.c[1] + t.n[1] * dist + up), t.c[2] + t.n[2] * dist];
  await page.evaluate(([p, c]) => { const g = window.__DARB__.game; g.cam.override = (cam) => { cam.position.set(p[0], p[1], p[2]); cam.lookAt(c[0], c[1], c[2]); if (cam.fov !== 55) { cam.fov = 55; cam.updateProjectionMatrix(); } }; g.player.teleport(p[0], p[1] + 80, p[2], 0); }, [pos, t.c]);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `artifacts/shots/final/${name}.png` });
  return true;
};
let bad = 0;
for (const t of targets.out) {
  const a = await shoot(`${t.id}-outside`, t.sign, Math.max(16, t.sign ? t.sign.size * 2.4 : 16), -2);
  const b = await shoot(`${t.id}-screen`, t.screen, t.screen ? Math.max(3.2, t.screen.size * 1.05) : 4);
  const c = await shoot(`${t.id}-plaque`, t.plaque, 1.9);
  const ok = a && b && c && t.counts.screens >= 2 && t.foreign.length === 0;
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${t.name.padEnd(13)} in ${t.building.padEnd(13)} sign ${a ? 'yes' : 'NO'} (${t.counts.signs}), screens ${t.counts.screens}, plaques ${t.counts.plaques}${t.foreign.length ? ', other-project images: ' + t.foreign.join(', ') : ''}`);
}
console.log(`image panels in the district: ${targets.total}; projects whose images appear: ${targets.everywhere.join(', ')}`);
if (errors.length) { console.log('browser errors:\n' + errors.slice(0, 5).join('\n')); bad++; }
console.log(bad ? 'project shots: FAIL' : 'project shots: PASS');
await browser.close();
process.exit(bad ? 1 : 0);
