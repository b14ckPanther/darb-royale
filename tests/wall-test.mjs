// Collision suite runner: `npm run test:walls`  (add --self-check to prove the suite can fail)
// Loads the real game in Chromium, runs the in-page suite against the fully built district and exits non-zero on any failure.
import { writeFileSync, mkdirSync } from 'node:fs';
import { launch, openGame } from './lib.mjs';

const selfCheck = process.argv.includes('--self-check');
const { browser, page, errors } = await launch();
let code = 0;
try {
  await openGame(page, '?test=1');
  const run = (opts) => page.evaluate((o) => window.__DARB__.runCollisionSuite(o), opts);
  const res = await run({});
  mkdirSync('artifacts', { recursive: true });
  writeFileSync('artifacts/wall-test.json', JSON.stringify(res, null, 2));
  const c = res.counts;
  console.log(`collision suite: ${res.ok ? 'PASS' : 'FAIL'} in ${(res.ms / 1000).toFixed(1)} s`);
  console.log(`  level: ${res.buildings} buildings, ${res.props} props, ${res.colliders} colliders from ${res.parts} model parts (${res.surfaceDetails} surface details ride on a solid part), ${res.orphanMeshes} meshes without a collider source`);
  console.log(`  walk:  ${c.walkRuns} runs / ${c.walkSteps} steps (sprint, jump, crouch; ${c.skippedStarts} blocked start points skipped)`);
  console.log(`  shots: ${c.shots} fired at every collider, checked against ${res.visualTriangles} rendered triangles (${c.shotEdgeRetests} edge grazes re-tested)`);
  console.log(`  controller safety net used ${c.controllerRejects} times in ${c.walkSteps} steps`);
  console.log(`  drive: ${res.driveTested ? `${c.driveRuns} runs / ${c.driveSteps} steps, ${Math.round(c.driveDistance ?? 0)} m driven flat out (${c.driveSkipped ?? 0} blocked start points skipped); the car itself walked into and shot at` : 'vehicle not built yet'}`);
  if (!res.ok) {
    console.log(`  failures: ${res.failureCount}`, res.byType);
    for (const f of res.failures.slice(0, 25)) console.log(`   - [${f.type}] ${f.solid}: ${f.detail}`);
    code = 1;
  }
  if (selfCheck) {
    await openGame(page, '?test=1');
    const bad = await run({ sabotage: true });
    const caught = !bad.ok && bad.failureCount > 0;
    console.log(`self-check (colliders removed from ${bad.sabotaged.join(', ')}): ${caught ? `suite correctly FAILED with ${bad.failureCount} findings` : 'suite did NOT notice — test is broken'}`, bad.byType);
    if (!caught) code = 1;
  }
  if (errors.length) { console.log('browser errors:\n' + errors.slice(0, 10).join('\n')); code = 1; }
} catch (e) {
  console.error('wall test crashed:', e);
  code = 1;
}
await browser.close();
process.exit(code);
