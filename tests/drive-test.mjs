// Car checks (Octavia RS): stands as modelled, enter, accelerate, brake, turn, reverse, exit. Prints measurements and fails on regressions.
import { readFileSync } from 'node:fs';
import { launch, openGame } from './lib.mjs';
const { browser, page, errors } = await launch();
await openGame(page, '?test=1');
const r = await page.evaluate(readFileSync('tests/drive-scenario.js', 'utf8'));
console.log(JSON.stringify(r, null, 1).replace(/\n\s+/g, ' '));
const bad = [];
if (!r.entered) bad.push('could not enter');
if (r.rest.onGround !== 4 || r.rest.up < 0.98) bad.push('does not rest on four wheels');
// lowered stance: standing still, the body sits where the model has it (within 1 cm), not on its bump stops or on tiptoe
if (Math.abs(r.rest.y) > 0.01 || r.rest.suspension.some((s, i) => Math.abs(s - r.rest.standing[i]) > 0.01)) bad.push(`ride height off: body ${r.rest.y} m, suspension ${r.rest.suspension} vs ${r.rest.standing}`);
if (r.colliders !== 2 || r.hullPts.some((n) => n < 20)) bad.push('collider is not the two hulls from the model');
if (!(r.accel.t50 > 1.5 && r.accel.t50 < 5)) bad.push(`0-50 km/h in ${r.accel.t50}s`);
if (Math.abs(r.accel.drift) > 1.5) bad.push('does not track straight');
if (!(r.brake.metres < 40)) bad.push(`braking distance ${r.brake.metres} m`);
if (!r.brake.insideLane || r.brake.hitSomething) bad.push('the sprint and stop did not stay inside the clear lane (the braking figure is not a clean measurement)');
if (!(Math.abs(r.turn.yawChangeDeg) > 40) || r.turn.up < 0.9) bad.push('does not turn / rolls over');
if (!(r.reverseKmh < -8)) bad.push('does not reverse');
if (r.exited.inCar || !r.exited.grounded) bad.push('exit failed');
if (errors.length) bad.push('browser errors: ' + errors.slice(0, 3).join(' | '));
console.log(bad.length ? `drive test: FAIL — ${bad.join('; ')}` : 'drive test: PASS');
await browser.close();
process.exit(bad.length ? 1 : 0);
