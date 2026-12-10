(async () => {
  const g = window.__DARB__.game; const v = g.vehicle; const p = g.player;
  if (!v) return 'no vehicle';
  g.startSandbox();
  const a = g.carAssets;
  const out = { size: a.size.toArray().map((x) => +x.toFixed(2)), wheelR: +a.wheelRadius.toFixed(3), wheels: a.wheelCenters.map((w) => w.toArray().map((x) => +x.toFixed(2))), hullPts: a.hullPoints.length / 3, bodyMeshes: a.body.children.length, wheelTris: a.wheels.map((w) => w.children.reduce((n, m) => n + m.geometry.attributes.position.count / 3, 0)) };
  // settle on a clear stretch of street pointing north
  const lane = window.__DARB__.api.clearLane(120); out.lane = lane;
  v.setSpawn(lane.x, lane.z - 3, 0); g.fastForward(1.5);
  out.rest = { y: +v.pos.y.toFixed(3), onGround: v.car.wheelsOnGround(), up: +new (p.pos.constructor)(0, 1, 0).applyQuaternion(v.quat).y.toFixed(3) };
  p.teleport(lane.x - 2.4, 0.1, lane.z - 3, 0); g.fastForward(0.2);
  out.canEnter = v.canEnter(p);
  g.input.scriptOnce = { interactPressed: true }; g.fastForward(0.3);
  out.entered = !!p.vehicle;
  // full throttle straight: time to 50 km/h, top speed, then brake
  g.input.script = { throttle: 1 };
  let t50 = null; const z0 = v.pos.z; const log = [];
  for (let t = 0; t < 7; t += 0.1) { g.fastForward(0.1); if (t50 === null && v.speed * 3.6 >= 50) t50 = +(t + 0.1).toFixed(1); if (Math.round(t * 10) % 10 === 9) log.push(+(v.speed * 3.6).toFixed(0)); }
  out.accel = { t50, kmhEachSecond: log, travelled: +(z0 - v.pos.z).toFixed(1), x: +v.pos.x.toFixed(2), drift: +(v.pos.x - lane.x).toFixed(2) };
  const vb = v.speed; const zb = v.pos.z;
  g.input.script = { throttle: -1 }; let tStop = 0; while (v.speed > 0.5 && tStop < 6) { g.fastForward(0.05); tStop += 0.05; }
  out.brake = { from: +(vb * 3.6).toFixed(0), seconds: +tStop.toFixed(2), metres: +(zb - v.pos.z).toFixed(1) };
  // turn: steer right at ~30 km/h for 2 s on the plaza
  g.input.script = {}; v.eject(false); v.setSpawn(0, 6, 0); g.fastForward(1); p.teleport(-2.2, 0.2, 6, 0); g.fastForward(0.1); v.tryEnter(p);
  g.input.script = { throttle: 0.6 }; g.fastForward(1.6);
  const yaw0 = v.yaw; g.input.script = { throttle: 0.5, steer: 1 }; g.fastForward(1.5);
  out.turn = { yawChangeDeg: +(((v.yaw - yaw0) * 180) / Math.PI).toFixed(0), speedKmh: +(v.speed * 3.6).toFixed(0), up: +new (p.pos.constructor)(0, 1, 0).applyQuaternion(v.quat).y.toFixed(2) };
  // reverse
  g.input.script = { throttle: -1 }; g.fastForward(3); out.reverseKmh = +(v.speed * 3.6).toFixed(0);
  out.kerb = (() => { g.input.script = {}; v.eject(false); v.setSpawn(-30, 18, Math.PI / 2 * 0); g.fastForward(1); p.teleport(-32.2, 0.1, 18, 0); g.fastForward(0.1); v.tryEnter(p); g.input.script = { throttle: 0.7 }; g.fastForward(3.2); return { z: +v.pos.z.toFixed(1), y: +v.pos.y.toFixed(2), kmh: +(v.speed * 3.6).toFixed(0), up: +new (p.pos.constructor)(0, 1, 0).applyQuaternion(v.quat).y.toFixed(2) }; })();
  g.input.script = {}; g.fastForward(1.5);
  g.input.scriptOnce = { interactPressed: true }; g.fastForward(0.3);
  out.exited = { inCar: !!p.vehicle, playerPos: p.pos.toArray().map((x) => +x.toFixed(1)), carPos: v.pos.toArray().map((x) => +x.toFixed(1)), grounded: p.motor.grounded, hp: v.hp };
  return out;
})()
