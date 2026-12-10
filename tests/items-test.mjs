// Backpacks and healing items: carry limits, the healing rule of each item, use time / slow-down / cancelling,
// the inventory screen, and bots (pick up, use, get interrupted, drop everything when eliminated).
//   node tests/items-test.mjs [--skip-real] [--skip-match]
// Part 1 runs scripted in the sandbox (deterministic, fixed time steps). Part 2 fast-forwards a bots-only match.
// Part 3 drives the inventory with a real keyboard and mouse in a full browser (pointer lock must be released and
// taken back, and the match must keep running). Every line printed is one rule; a FAIL line fails the test.
import { launch, openGame } from './lib.mjs';
const skipReal = process.argv.includes('--skip-real'), skipMatch = process.argv.includes('--skip-match');
const fails = [];
const report = (rows) => { for (const [name, ok, detail] of rows) { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail !== undefined ? `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); if (!ok) fails.push(name); } };

// ------------------------------------------------------------------ part 1: rules (sandbox, scripted)
{
  const { browser, page, errors } = await launch();
  await openGame(page, '?test=1');
  const rows = await page.evaluate(async () => {
    const D = window.__DARB__, g = D.game, p = g.player;
    const { makeWeapon, HEALS, HEAL_IDS, PACKS, ITEMS } = D.api;
    const V = p.pos.constructor;
    const rows = [];
    const check = (name, ok, detail) => rows.push([name, !!ok, detail === undefined ? undefined : JSON.parse(JSON.stringify(detail))]); // detail as it is now, not as it ends up
    const near = (a, b, tol) => Math.abs(a - b) <= tol;
    const FRAME = 1 / 60;
    let lane;
    const fresh = () => {
      g.startSandbox(); g.clearSandbox(); g.loot.reset(); g.invulnerable = false; g.setInventory(false, false);
      lane = g.clearLane(60);
      p.resetLoadout(); g.spawnPlayerAt(lane.x, 0.1, lane.z - 2, 0); g.cam.yaw = 0; g.cam.pitch = 0; g.cam.firstPerson = false;
      g.input.script = null; g.input.scriptOnce = null; g.fastForward(0.4);
    };
    const here = (dx = 0, dz = 0) => new V(p.pos.x + dx, p.pos.y + 0.02, p.pos.z + dz);
    const drops = (f) => g.loot.drops.filter((d) => !d.taken && f(d.item));
    const events = { heal: [], denied: [], pickup: [] };
    g.events.on('heal', (e) => events.heal.push({ who: e.who === p ? 'player' : e.who.name, phase: e.phase, item: e.item, healed: e.healed }));
    g.events.on('denied', (e) => events.denied.push(e.text));
    g.events.on('pickup', (e) => events.pickup.push({ who: e.who === p ? 'player' : e.who.name, kind: e.kind, label: e.label }));
    /** Run a use to its end; returns the simulated seconds it took (or -1 if it did not start). */
    const useAndTime = (id, extra) => {
      if (!g.combat.startUse(p, id)) return -1;
      let t = 0;
      while (p.useItem && t < 20) { if (extra) extra(t); g.fastForward(FRAME, FRAME); t += FRAME; }
      return t;
    };

    // ---- 1. capacity model
    fresh();
    check('capacity: none / Lv1 / Lv2 / Lv3 = 60 / 100 / 150 / 210', [0, 1, 2, 3].every((l) => { p.setPack(l); return p.capacity === ITEMS.capacity[l] && PACKS[l].capacity === ITEMS.capacity[l]; }) && String(ITEMS.capacity) === '60,100,150,210', ITEMS.capacity);
    const fits = [0, 1, 2, 3].map((l) => { p.resetLoadout(); p.setPack(l); return p.addItem('med', 99); });
    check('carry limit per level: med kits (14 each) that fit = 4 / 7 / 10 / 15', String(fits) === '4,7,10,15', fits);
    p.resetLoadout(); p.addAmmo('cell', 100); p.giveItem('bandage', 2); p.giveItem('aid', 1); p.giveItem('med', 1);
    check('load = ammo and healing items by weight (100 cells + 2 bandages + aid + med = 48)', near(p.load, 100 * 0.2 + 2 * 3 + 8 + 14, 1e-6), p.load);
    p.giveWeapon(makeWeapon('carbine')); p.giveWeapon(makeWeapon('lance')); p.armor = 100;
    check('weapons and worn armor take no carry space', near(p.load, 48, 1e-6), p.load);

    // ---- 2. pickups are refused when full, accepted after upgrading
    fresh();
    g.loot.spawn({ kind: 'ammo', type: 'cell', amount: 240 }, here()); g.fastForward(0.4);
    check('no backpack: 240 pulse cells picked up (48 of 60)', p.ammo.cell === 240 && near(p.load, 48, 1e-6), { cell: p.ammo.cell, load: p.load });
    events.denied.length = 0;
    const shells = g.loot.spawn({ kind: 'ammo', type: 'shell', amount: 36 }, here()); g.fastForward(0.4);
    check('partial pickup: only the 12 shells that fit are taken, 24 stay on the ground', p.ammo.shell === 12 && shells.item.amount === 24 && !shells.taken && near(p.load, 60, 1e-6), { shell: p.ammo.shell, left: shells.item.amount, load: p.load });
    const band = g.loot.spawn({ kind: 'heal', id: 'bandage', count: 1 }, here()); g.fastForward(0.5);
    check('full: a bandage is refused (stays on the ground, none carried)', p.items.bandage === 0 && !band.taken && g.loot.take(band, p, false) === false, { bandage: p.items.bandage, taken: band.taken });
    check('full: the refusal is shown with used/total ("Pack full 60/60 ...")', events.denied.length >= 1 && events.denied.every((t) => /^Pack full 60\/60 · .+ left$/.test(t)) && /60\/60/.test(document.querySelector('.deny').textContent) && document.querySelector('.deny').classList.contains('on'), { events: events.denied, shown: document.querySelector('.deny').textContent });
    check('HUD shows carried/capacity 60/60', document.querySelector('.packline .pnum').textContent === '60/60', document.querySelector('.packline .pnum').textContent);
    g.loot.spawn({ kind: 'pack', level: 1 }, here()); g.fastForward(0.8);
    check('after picking up a level 1 backpack the refused items are accepted', p.pack === 1 && p.capacity === 100 && p.items.bandage === 1 && p.ammo.shell === 36 && near(p.load, 48 + 36 + 3, 1e-6), { pack: p.pack, bandage: p.items.bandage, shell: p.ammo.shell, load: p.load });
    check('never over capacity through pickups', p.load <= p.capacity + 1e-6, { load: p.load, cap: p.capacity });

    // ---- 3. a better backpack replaces the old one (which drops); a worse one is not taken
    g.loot.spawn({ kind: 'pack', level: 3 }, here()); g.fastForward(0.6);
    const old = drops((i) => i.kind === 'pack');
    check('upgrade Lv1 -> Lv3: Lv3 worn, the Lv1 pack is on the ground', p.pack === 3 && p.capacity === 210 && old.length === 1 && old[0].item.level === 1, { pack: p.pack, ground: old.map((d) => d.item.level) });
    check('the backpack model on the back is the level worn', p.backMount.children.length === 1 && p.backMount.children[0].name === 'item:pack3' && p.backMount.parent === p.rig.bones.Chest, p.backMount.children.map((c) => c.name));
    g.fastForward(1.5);
    check('a worse backpack is not picked up (walking over it, or with the take call)', p.pack === 3 && !old[0].taken && g.loot.take(old[0], p, true) === false && g.loot.useful(old[0], p) === false, { pack: p.pack });

    // ---- 4. dropping the backpack: what no longer fits goes down with it
    fresh();
    p.setPack(3); p.addAmmo('cell', 240); p.addAmmo('shell', 36); p.addAmmo('core', 20); p.giveItem('bandage', 4); p.giveItem('aid', 2); p.giveItem('med', 2);
    const before = { ...p.ammo, ...p.items, load: p.load };
    g.setInventory(true); g.inventoryAction('drop', 'pack'); g.setInventory(false, false); g.fastForward(1.2);
    const ground = (kind, key) => drops((i) => i.kind === kind && (i.type ?? i.id) === key).reduce((n, d) => n + (d.item.amount ?? d.item.count), 0);
    const kept = ['cell', 'shell', 'core'].every((t) => p.ammo[t] + ground('ammo', t) === before[t]) && ['bandage', 'aid', 'med'].every((id) => p.items[id] + ground('heal', id) === before[id]);
    check('drop backpack: pack on the ground, load back within the bare-handed limit, nothing lost', p.pack === 0 && p.load <= 60 + 1e-6 && drops((i) => i.kind === 'pack' && i.level === 3).length === 1 && kept && before.load > 60, { before, load: p.load, ammo: p.ammo, items: p.items });
    check('a dropped backpack is not walked straight back into', p.pack === 0);
    g.input.scriptOnce = { interactPressed: true }; g.fastForward(0.3);
    check('...but it can be picked up again with the interact key', p.pack === 3, { pack: p.pack });

    // ---- 5. healing rules
    const heal = (id, hp, n = 1) => { fresh(); p.giveItem(id, n); p.hp = hp; const t = useAndTime(id); return { t, hp: p.hp, left: p.items[id] }; };
    const refused = (id, hp) => { fresh(); p.giveItem(id, 1); p.hp = hp; const started = g.combat.startUse(p, id); g.fastForward(0.2); return !started && !p.useItem && p.items[id] === 1 && p.hp === hp; };
    let r = heal('bandage', 30);
    check('bandage: +15 health (30 -> 45), one consumed', r.hp === 45 && r.left === 0, r);
    r = heal('bandage', 70);
    check('bandage: never above 75 (70 -> 75)', r.hp === 75, r);
    check('bandage: refused at 75 and above (not consumed)', refused('bandage', 75) && refused('bandage', 90));
    fresh(); p.giveItem('bandage', 6); p.hp = 20; for (let i = 0; i < 6 && p.hp < 100; i++) if (useAndTime('bandage') < 0) break;
    check('bandages alone stop at 75 (20 -> 35 -> 50 -> 65 -> 75, the rest unused)', p.hp === 75 && p.items.bandage === 2, { hp: p.hp, left: p.items.bandage });
    r = heal('aid', 10);
    check('first aid kit: health to exactly 75 (10 -> 75), one consumed', r.hp === 75 && r.left === 0, r);
    r = heal('aid', 60);
    check('first aid kit: 60 -> 75', r.hp === 75, r);
    check('first aid kit: refused at 75 and above (not consumed)', refused('aid', 75) && refused('aid', 99));
    r = heal('med', 10);
    check('med kit: health to full (10 -> 100), one consumed', r.hp === 100 && r.left === 0, r);
    r = heal('med', 80);
    check('med kit: heals above 75 (80 -> 100)', r.hp === 100, r);
    check('med kit: refused at full health (not consumed)', refused('med', 100));
    check('stated use times: bandage 2.0 s, first aid kit 4.5 s, med kit 7.0 s', HEALS.bandage.time === 2 && HEALS.aid.time === 4.5 && HEALS.med.time === 7, HEAL_IDS.map((id) => HEALS[id].time));
    for (const id of HEAL_IDS) {
      fresh(); p.giveItem(id, 1); p.hp = 20;
      let midHp = -1, midCount = -1;
      const t = useAndTime(id, (tt) => { if (tt > HEALS[id].time * 0.9 && midHp < 0) { midHp = p.hp; midCount = p.items[id]; } });
      check(`${HEALS[id].name}: the use takes its stated ${HEALS[id].time} s; nothing is consumed or healed before it completes`, near(t, HEALS[id].time, 0.04) && midHp === 20 && midCount === 1, { seconds: +t.toFixed(3), hpAt90pct: midHp, countAt90pct: midCount });
    }

    // ---- 6. movement is slowed during a use; walking does not cancel
    fresh(); p.giveItem('aid', 1); p.hp = 30;
    g.input.script = { moveY: 1 }; g.fastForward(1.5); // settled at the normal pace, whatever the acceleration tuning is
    const normal = p.motor.horizontalSpeed();
    g.combat.startUse(p, 'aid'); g.fastForward(1.5);
    const slowed = p.motor.horizontalSpeed(), stillUsing = p.useItem === 'aid';
    g.fastForward(3.2);
    const after = p.motor.horizontalSpeed();
    g.input.script = null;
    check('movement slowed to 55% while using (and back to normal after)', stillUsing && normal > 1 && near(slowed / normal, ITEMS.useMoveScale, 0.03) && ITEMS.useMoveScale === 0.55 && near(after / normal, 1, 0.04) && p.hp === 75, { normal: +normal.toFixed(2), during: +slowed.toFixed(2), after: +after.toFixed(2) });

    // ---- 7. cancelling
    const cancelCase = (script, armed = true) => {
      fresh(); if (armed) { p.giveWeapon(makeWeapon('carbine')); p.giveWeapon(makeWeapon('scatter')); p.addAmmo('cell', 60); }
      p.giveItem('med', 1); p.hp = 40; events.heal.length = 0;
      g.combat.startUse(p, 'med'); g.fastForward(1.0);
      const was = p.useItem;
      if (typeof script === 'function') script(); else g.input.script = script;
      g.fastForward(0.25); g.input.script = null;
      const out = { was, now: p.useItem, med: p.items.med, hp: p.hp, shots: p.shotsFired, cancelEvent: events.heal.some((e) => e.phase === 'cancel' && e.who === 'player'), speedScale: p.motor.speedScale };
      g.fastForward(8); out.hpLater = p.hp; out.medLater = p.items.med;
      return out;
    };
    r = cancelCase({ fire: true, firePressed: true });
    check('firing cancels the use; the item is not consumed and nothing is healed', r.was === 'med' && r.now === null && r.med === 1 && r.hp === 40 && r.hpLater === 40 && r.medLater === 1 && r.shots > 0 && r.cancelEvent && r.speedScale === 1, r);
    r = cancelCase({ moveY: 1, sprint: true });
    check('sprinting cancels the use; the item is not consumed and nothing is healed', r.was === 'med' && r.now === null && r.med === 1 && r.hp === 40 && r.hpLater === 40 && r.medLater === 1 && r.cancelEvent && r.speedScale === 1, r);
    r = cancelCase({ moveY: 1 });
    check('walking does not cancel (use completes, med kit consumed, health full)', r.was === 'med' && r.now === 'med' && r.hpLater === 100 && r.medLater === 0, r);
    r = cancelCase({ sprint: true });
    check('holding sprint without moving does not cancel', r.now === 'med' && r.hpLater === 100, r);
    r = cancelCase(() => { g.input.scriptOnce = { slot: 2 }; });
    check('switching weapon cancels the use (item kept)', r.now === null && r.med === 1 && r.hpLater === 40, r);
    r = cancelCase(() => { g.input.scriptOnce = { use: 3 }; });
    check('pressing the item key again cancels the use (item kept)', r.now === null && r.med === 1 && r.hpLater === 40, r);
    r = cancelCase(() => { g.combat.damage(p, 10, null, { cause: 'weapon' }); });
    check('taking damage does not cancel (30 after the hit, then full)', r.now === 'med' && r.hp === 30 && r.hpLater === 100 && r.medLater === 0, r);
    r = cancelCase(() => { g.combat.damage(p, 999, null, { cause: 'weapon' }); });
    check('being eliminated ends the use and the med kit is dropped as loot', r.now === null && !p.alive && drops((i) => i.kind === 'heal' && i.id === 'med').length === 1, r);
    { fresh(); const v = g.vehicle; p.giveItem('aid', 1); p.hp = 40;
      if (v) { p.teleport(lane.x - 2.4, 0.1, lane.z - 3, 0); v.setSpawn(lane.x, lane.z - 3, 0); g.fastForward(0.8); g.combat.startUse(p, 'aid'); g.fastForward(0.5); const entered = v.tryEnter(p); g.fastForward(0.3);
        const blocked = g.combat.startUse(p, 'aid') === false;
        check('getting in the Toyota cancels the use; items cannot be used while driving', entered && p.useItem === null && p.items.aid === 1 && blocked, { entered, use: p.useItem, aid: p.items.aid, blocked });
        v.eject(); g.fastForward(0.3); } }

    // ---- 8. quick-use keys, progress ring, HUD counts
    fresh(); p.giveItem('bandage', 3); p.giveItem('aid', 2); p.giveItem('med', 1); p.hp = 30;
    const counts = [...document.querySelectorAll('.quick .qslot')].map((q) => `${q.dataset.item}:${q.querySelector('b').textContent}:${q.querySelector('kbd').textContent}`);
    g.fastForward(0.1);
    const counts2 = [...document.querySelectorAll('.quick .qslot')].map((q) => `${q.dataset.item}:${q.querySelector('b').textContent}:${q.querySelector('kbd').textContent}:${q.querySelector('span').textContent}`);
    check('HUD quick bar: three slots with counts and keys 3 / 4 / 5', String(counts2) === 'bandage:3:3:Bandage,aid:2:4:First aid kit,med:1:5:Med kit', counts2.length ? counts2 : counts);
    const ring = document.querySelector('.use-ring'), arc = ring.querySelector('.arc');
    const ringOff = !ring.classList.contains('on');
    g.input.scriptOnce = { use: 1 }; g.fastForward(0.5);
    const a1 = parseFloat(arc.getAttribute('stroke-dasharray')), on1 = ring.classList.contains('on'), using1 = p.useItem, label = ring.querySelector('.ulabel').textContent;
    g.fastForward(1.0);
    const a2 = parseFloat(arc.getAttribute('stroke-dasharray'));
    g.fastForward(0.7);
    check('key 3 uses a bandage; the progress ring is shown, fills with the use, and goes away', ringOff && using1 === 'bandage' && on1 && near(a1, 25, 3) && near(a2, 75, 3) && /Bandage/i.test(label) && !ring.classList.contains('on') && p.hp === 45, { a1, a2, label, hp: p.hp });
    g.input.scriptOnce = { use: 2 }; g.fastForward(0.2); const k4 = p.useItem; g.fastForward(4.6);
    g.input.scriptOnce = { use: 3 }; g.fastForward(0.2); const k5 = p.useItem; g.fastForward(7.1);
    check('keys 4 and 5 use the first aid kit and the med kit', k4 === 'aid' && k5 === 'med' && p.hp === 100 && p.items.aid === 1 && p.items.med === 0, { k4, k5, hp: p.hp, items: p.items });
    const best = (hp, items) => { fresh(); for (const id in items) p.giveItem(id, items[id]); p.hp = hp; g.input.scriptOnce = { use: 4 }; g.fastForward(0.2); return p.useItem; };
    const b = [best(30, { bandage: 2, aid: 1, med: 1 }), best(62, { bandage: 2, aid: 1, med: 1 }), best(85, { bandage: 2, aid: 1, med: 1 }), best(85, { bandage: 2, aid: 1 }), best(50, { med: 1 })];
    check('Q picks the item that suits the health: 30 -> first aid kit, 62 -> bandage, 85 -> med kit, 85 without one -> nothing, 50 with only a med kit -> med kit', String(b) === 'aid,bandage,med,,med', b);
    check('use animation: the working hand follows its target and moves while using (first aid kit, 2 s)', (() => { fresh(); p.giveItem('aid', 1); p.hp = 30; g.combat.startUse(p, 'aid'); g.fastForward(0.5); const t0 = p.usePose.travel; let worst = 0; for (let i = 0; i < 90; i++) { g.fastForward(FRAME, FRAME); worst = Math.max(worst, p.usePose.error); } rows.push(['   (palm-to-target worst mm, hand travel m)', true, { worstMm: +(worst * 1000).toFixed(1), travel: +(p.usePose.travel - t0).toFixed(3) }]); return worst < 0.03 && p.usePose.amount > 0.9 && p.pose.healing === true && p.rig.bones.HandL.children.some((c) => c.name === 'itemProp' && c.visible); })());

    // ---- 9. inventory screen (scripted part: contents and actions; real keyboard and mouse are checked in part 3)
    fresh(); p.giveWeapon(makeWeapon('carbine')); p.giveWeapon(makeWeapon('scatter')); p.addAmmo('cell', 90); p.addAmmo('shell', 12); p.setPack(2);
    p.giveItem('bandage', 4); p.giveItem('aid', 2); p.giveItem('med', 1); p.armor = 50; p.hp = 38; g.fastForward(0.2);
    g.input.scriptOnce = { invPressed: true }; g.fastForward(0.2);
    const inv = document.querySelector('.inv');
    const text = inv.textContent.replace(/\s+/g, ' ');
    const open = g.inventoryOpen && inv.classList.contains('on');
    check('Tab opens the inventory: both weapons, ammo by type, three healing items with counts, armor, backpack level and 72 / 150',
      open && ['Pulse Carbine', 'Arc Scatter', 'Pulse cells', 'Arc shells', 'Lance cores', 'Sunburst charges', 'Bandage', 'First aid kit', 'Med kit', 'Aegis armor', 'Field pack', 'Level 2 of 3', '72 / 150', '50 / 100'].every((s) => text.includes(s))
      && inv.querySelector('.irow[data-id="bandage"] .icount b').textContent === '4' && inv.querySelector('.irow[data-id="cell"] .icount b').textContent === '90', text.slice(0, 400));
    const press = (sel) => { const el = inv.querySelector(sel); if (!el) return false; el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); return true; };
    const t0 = g.time, z0 = p.pos.z, s0 = p.shotsFired;
    g.input.script = { moveY: 1, fire: true, firePressed: true }; g.fastForward(1); g.input.script = null;
    check('inventory open: the match keeps running, the player can still walk, the trigger is ignored', !g.paused && g.time - t0 > 0.9 && z0 - p.pos.z > 1.5 && p.shotsFired === s0 && g.inventoryOpen, { dt: +(g.time - t0).toFixed(2), moved: +(z0 - p.pos.z).toFixed(2), shots: p.shotsFired - s0 });
    press('.irow[data-id="aid"] button[data-act="use"]'); g.fastForward(0.3);
    check('inventory Use starts the use (ring on, row marked)', p.useItem === 'aid' && ring.classList.contains('on') && inv.querySelector('.irow[data-id="aid"]').classList.contains('using'), { use: p.useItem });
    g.fastForward(4.5);
    check('...and it completes with the inventory still open (38 -> 75, count 2 -> 1)', p.hp === 75 && p.items.aid === 1 && inv.querySelector('.irow[data-id="aid"] .icount b').textContent === '1' && inv.querySelector('.irow[data-id="aid"] button[data-act="use"]').disabled, { hp: p.hp, aid: p.items.aid });
    press('.irow[data-id="cell"] button[data-act="drop"]'); press('.irow[data-id="bandage"] button[data-act="drop"]'); g.fastForward(1.0);
    check('inventory Drop: 30 cells and one bandage go to the ground and stay there', p.ammo.cell === 60 && p.items.bandage === 3 && ground('ammo', 'cell') === 30 && ground('heal', 'bandage') === 1, { cell: p.ammo.cell, bandage: p.items.bandage });
    press('.irow[data-kind="weapon"][data-id="1"] button[data-act="equip"]'); g.fastForward(0.5);
    const eq = p.weapon.def.id;
    press('.irow[data-kind="weapon"][data-id="1"] button[data-act="drop"]'); g.fastForward(1.0);
    check('inventory Equip / Drop on a weapon', eq === 'scatter' && p.weapons[1] === null && p.weapon.def.id === 'carbine' && drops((i) => i.kind === 'weapon' && i.weapon.def.id === 'scatter').length === 1, { eq, weapons: p.weapons.map((w) => w && w.def.id) });
    g.input.scriptOnce = { invPressed: true }; g.fastForward(0.2);
    check('Tab closes it again', !g.inventoryOpen && !inv.classList.contains('on'));

    // ---- 10. bots (one bot, the rest of the lobby out of the way)
    const m = g.match; D.menus.show(null); m.replayEnabled = false; g.invulnerable = true; g.rng.seed(77);
    m.start(); for (let i = 0; i < 60 && g.phase === 'drop'; i++) g.fastForward(1);
    const bot = m.bots[0];
    for (const o of m.bots) if (o !== bot && o.alive) g.combat.damage(o, 9999, null, { cause: 'water' });
    g.fastForward(1.5); g.loot.reset();
    lane = g.clearLane(60);
    const stage = (hp, items = {}, opts = {}) => {
      g.loot.reset(); bot.resetLoadout(); bot.resetAI(); bot.teleport(lane.x, 0.1, lane.z - 4, 0);
      p.teleport(lane.x > 0 ? -112 : 112, 0.3, 70, 0); // the human far away, out of sight
      if (opts.weapon) { bot.giveWeapon(makeWeapon('carbine')); bot.addAmmo('cell', 60); }
      for (const id in items) bot.giveItem(id, items[id]);
      bot.hp = hp; g.fastForward(0.2);
    };
    const botAt = (dz) => new V(bot.pos.x, bot.pos.y + 0.02, bot.pos.z + dz);
    stage(100, {}, { weapon: true });
    g.loot.spawn({ kind: 'heal', id: 'bandage', count: 2 }, botAt(-5)); g.loot.spawn({ kind: 'heal', id: 'aid', count: 1 }, botAt(-8)); g.loot.spawn({ kind: 'pack', level: 2 }, botAt(-11));
    for (let i = 0; i < 40 && !(bot.pack === 2 && bot.items.aid === 1 && bot.items.bandage === 2); i++) g.fastForward(0.5);
    check('bot walks to and picks up healing items and a backpack', bot.pack === 2 && bot.items.bandage === 2 && bot.items.aid === 1 && bot.backMount.children[0]?.name === 'item:pack2', { pack: bot.pack, items: bot.items, state: bot.state });
    const worse = g.loot.spawn({ kind: 'pack', level: 1 }, botAt(0)); g.fastForward(1.5);
    check('bot only takes backpack upgrades (a Lv1 at its feet is left while wearing Lv2)', bot.pack === 2 && !worse.taken && bot.wants(worse) === 0);
    stage(100, {}, { weapon: true }); bot.ammo.cell = 240; bot.ammo.shell = 12; // exactly 60 of 60
    const medDrop = g.loot.spawn({ kind: 'heal', id: 'med', count: 1 }, botAt(0)); const cellDrop = g.loot.spawn({ kind: 'ammo', type: 'shell', amount: 6 }, botAt(0.3)); g.fastForward(1.5);
    check('bot carry limit: at 60/60 it cannot take a med kit or more ammo, and does not want them', bot.items.med === 0 && !medDrop.taken && !cellDrop.taken && bot.wants(medDrop) === 0 && g.loot.take(medDrop, bot, true) === false && bot.load <= bot.capacity, { load: bot.load, cap: bot.capacity });
    const botUse = (hp, items, secs) => { stage(hp, items, { weapon: true }); let first = null; for (let t = 0; t < secs; t += 0.1) { g.fastForward(0.1); if (!first && bot.useItem) first = bot.useItem; } return { first, hp: bot.hp, items: { ...bot.items } }; };
    r = botUse(40, { bandage: 1, aid: 1 }, 7);
    check('bot out of combat at 40 health uses a first aid kit (-> 75)', r.first === 'aid' && r.hp === 75 && r.items.aid === 0 && r.items.bandage === 1, r);
    r = botUse(62, { bandage: 2, aid: 1, med: 1 }, 4);
    check('bot at 62 health uses a bandage, not a kit (-> 75)', r.first === 'bandage' && r.hp === 75 && r.items.bandage === 1 && r.items.aid === 1 && r.items.med === 1, r);
    r = botUse(30, { bandage: 1, med: 1 }, 9);
    check('bot at 30 health and safe uses its med kit (-> 100)', r.first === 'med' && r.hp === 100 && r.items.med === 0, r);
    r = botUse(80, { bandage: 2, aid: 1, med: 1 }, 3);
    check('bot at 80 health uses nothing', r.first === null && r.hp === 80, r);
    // interrupted: an enemy walks into view while the bot is three seconds into a med kit
    stage(30, { med: 1 }, { weapon: true }); for (let i = 0; i < 30 && !bot.useItem; i++) g.fastForward(0.1);
    const started = bot.useItem; g.fastForward(1.5);
    g.invulnerable = true; p.teleport(bot.pos.x, 0.1, bot.pos.z - 9, 0); bot.aimYaw = 0;
    let cancelledAt = -1; for (let t = 0; t < 3 && cancelledAt < 0; t += 0.1) { g.fastForward(0.1); if (!bot.useItem) cancelledAt = t; }
    const s1 = bot.shotsFired; g.fastForward(1.5);
    check('bot is interrupted by an enemy in sight: drops the use, keeps the med kit, opens fire', started === 'med' && cancelledAt >= 0 && bot.items.med === 1 && bot.hp === 30 && bot.shotsFired > 0, { started, cancelledAt: +cancelledAt.toFixed(1), med: bot.items.med, hp: bot.hp, shots: bot.shotsFired, s1 });

    // ---- 11. an eliminated bot drops everything it carries
    stage(100, { bandage: 3, aid: 2, med: 1 }, {});
    bot.giveWeapon(makeWeapon('carbine')); bot.giveWeapon(makeWeapon('lance', true)); bot.ammo.cell = 77; bot.ammo.core = 9; bot.ammo.shell = 5; bot.setPack(2); bot.armor = 80;
    g.loot.reset(); g.fastForward(0.1);
    const spot = bot.pos.clone();
    g.combat.damage(bot, 9999, null, { cause: 'zone' }); g.fastForward(2.5); // the zone does not burn armor away first, so the armor it wore is still there to drop
    const all = g.loot.drops.filter((d) => !d.taken && Math.hypot(d.pos.x - spot.x, d.pos.z - spot.z) < 3).map((d) => d.item);
    const sum = (f) => all.filter(f).reduce((n, i) => n + (i.amount ?? i.count ?? 1), 0);
    const got = {
      weapons: all.filter((i) => i.kind === 'weapon').map((i) => (i.weapon.gilded ? 'gilded ' : '') + i.weapon.def.id).sort().join(','),
      cell: sum((i) => i.kind === 'ammo' && i.type === 'cell'), core: sum((i) => i.kind === 'ammo' && i.type === 'core'), shell: sum((i) => i.kind === 'ammo' && i.type === 'shell'),
      bandage: sum((i) => i.kind === 'heal' && i.id === 'bandage'), aid: sum((i) => i.kind === 'heal' && i.id === 'aid'), med: sum((i) => i.kind === 'heal' && i.id === 'med'),
      pack: all.filter((i) => i.kind === 'pack').map((i) => i.level).join(','), armor: all.filter((i) => i.kind === 'armor').map((i) => i.amount).join(','), drops: all.length,
    };
    check('eliminated bot: both weapons, all ammo, all healing items, the backpack and its armor are on the ground',
      !bot.alive && got.weapons === 'carbine,gilded lance' && got.cell === 77 && got.core === 9 && got.shell === 5 && got.bandage === 3 && got.aid === 2 && got.med === 1 && got.pack === '2' && got.armor === '100' && got.drops === 10, got);
    check('...and it carries nothing afterwards', bot.weapons.every((w) => !w) && bot.load === 0 && bot.pack === 0 && bot.backMount.children.length === 0, { load: bot.load, pack: bot.pack });
    const mine = g.loot.drops.find((d) => d.item.kind === 'pack');
    check('the player can loot it (backpack taken from the eliminated bot)', g.loot.take(mine, p, false) === true && p.pack === 2, { pack: p.pack });
    return rows;
  });
  report(rows);
  if (errors.length) { console.log('browser errors:', errors.slice(0, 6).join('\n')); fails.push('browser errors (part 1)'); }
  await browser.close();
}

// ------------------------------------------------------------------ part 2: bots in a simulated match
if (!skipMatch) {
  const { browser, page, errors } = await launch();
  await openGame(page, '?test=1');
  const res = await page.evaluate(async () => {
    const D = window.__DARB__, g = D.game;
    const out = { matches: [] };
    for (const seed of [11, 29]) {
      g.rng.seed(seed);
      const geared = new Set(); // bots seen carrying something (the kill event arrives after their loot has dropped)
      const s = { seed, healPickups: 0, packPickups: 0, usesStarted: 0, usesDone: 0, usesCancelled: 0, byItem: {}, overCapacity: 0, usedAboveCap: 0, maxPack: 0, packsWorn: 0, deathsWithGear: 0, gearDropped: 0, healedTotal: 0 };
      const offs = [
        g.events.on('pickup', (e) => { if (e.who === g.player) return; if (e.kind === 'heal') s.healPickups++; if (e.kind === 'pack') s.packPickups++; }),
        g.events.on('heal', (e) => { if (e.who === g.player) return; if (e.phase === 'start') { s.usesStarted++; if (e.who.hp >= D.api.HEALS[e.item].cap) s.usedAboveCap++; } if (e.phase === 'cancel') s.usesCancelled++; if (e.phase === 'end') { s.usesDone++; s.byItem[e.item] = (s.byItem[e.item] || 0) + 1; s.healedTotal += e.healed; } }),
        g.events.on('kill', (e) => { if (e.victim !== g.player && geared.has(e.victim)) s.deathsWithGear++; }),
      ];
      g.invulnerable = false; g.match.replayEnabled = false; D.menus.show(null);
      g.match.start();
      g.combat.damage(g.player, 9999, null, { cause: 'water' }); // bots only
      let t = 0;
      for (; t < 420; t += 1) {
        g.fastForward(1);
        const alive = g.match.bots.filter((b) => b.alive);
        for (const b of alive) { if (b.load > b.capacity + 1e-6) s.overCapacity++; s.maxPack = Math.max(s.maxPack, b.pack); if (b.load > 0 || b.pack > 0 || b.weapons.some(Boolean)) geared.add(b); else geared.delete(b); }
        if (alive.length <= 1 && t > 60) break;
      }
      s.packsWorn = g.match.bots.filter((b) => b.pack > 0 || b.packAtDeath > 0).length;
      s.seconds = t; s.alive = g.match.bots.filter((b) => b.alive).length;
      // after a kill the victim must be empty-handed (everything went to the ground)
      s.deadStillCarrying = g.match.bots.filter((b) => !b.alive && (b.load > 0 || b.pack > 0 || b.weapons.some(Boolean))).length;
      s.groundHealsAndPacks = g.loot.drops.filter((d) => d.item.kind === 'heal' || d.item.kind === 'pack').length;
      for (const off of offs) off();
      out.matches.push(s);
    }
    // loot table sanity over the district's real loot spots: counts by kind and place, summed over four layouts
    const tally = {};
    const inside = (pos) => g.district.buildings.some((b) => pos.x > b.x0 && pos.x < b.x1 && pos.z > b.z0 && pos.z < b.z1);
    out.layouts = 4;
    for (let n = 0; n < out.layouts; n++) { g.rng.seed(5 + n * 17); g.loot.reset(); g.loot.spawnInitial(g.district.loot);
      // the caches too: open every one
      for (const c of g.loot.caches) g.loot.openCache(c, null);
    for (const d of g.loot.drops) { const it = d.item; const k = it.kind === 'heal' ? it.id : it.kind === 'pack' ? `pack${it.level}` : it.kind; const where = inside(d.pos) ? 'indoor' : 'street'; tally[k] = tally[k] || { street: 0, indoor: 0 }; tally[k][where] += it.kind === 'heal' ? it.count : 1; } }
    out.tally = tally; out.spots = { street: g.district.loot.filter((l) => l.tier === 0).length, indoor: g.district.loot.filter((l) => l.tier === 1).length, caches: g.district.loot.filter((l) => l.tier === 2).length };
    return out;
  });
  const rows = [];
  const sum = (k) => res.matches.reduce((n, m) => n + m[k], 0);
  for (const m of res.matches) rows.push([`   match seed ${m.seed}: ${m.seconds}s, ${m.alive} alive at the end`, true, m]);
  rows.push(['simulated matches: bots pick up healing items', sum('healPickups') >= 10, sum('healPickups')]);
  rows.push(['simulated matches: bots pick up backpacks', sum('packPickups') >= 4 && Math.max(...res.matches.map((m) => m.maxPack)) >= 2, { pickups: sum('packPickups'), bestLevelWorn: Math.max(...res.matches.map((m) => m.maxPack)) }]);
  rows.push(['simulated matches: bots complete item uses and are healed by them', sum('usesDone') >= 3 && sum('healedTotal') >= 45, { started: sum('usesStarted'), done: sum('usesDone'), cancelled: sum('usesCancelled'), healed: sum('healedTotal') }]);
  rows.push(['simulated matches: no bot ever exceeds its carry capacity', sum('overCapacity') === 0, sum('overCapacity')]);
  rows.push(['simulated matches: no bot starts an item at or above its cap', sum('usedAboveCap') === 0, sum('usedAboveCap')]);
  rows.push(['simulated matches: eliminated bots are left carrying nothing', sum('deadStillCarrying') === 0 && sum('deathsWithGear') > 0, { deadStillCarrying: sum('deadStillCarrying'), eliminatedWithGear: sum('deathsWithGear') }]);
  rows.push(['simulated matches still end with one bot standing', res.matches.every((m) => m.alive <= 1), res.matches.map((m) => m.alive)]);
  const T = res.tally, n = (k) => (T[k] ? T[k].street + T[k].indoor : 0);
  const per = (k) => +(n(k) / res.layouts).toFixed(1);
  rows.push([`   loot per match, ground spots plus opened caches, mean of ${res.layouts} layouts (street / inside buildings totals in detail)`, true, { spots: res.spots, perMatch: Object.fromEntries(Object.keys(T).sort().map((k) => [k, per(k)])), totals: T }]);
  rows.push(['loot amounts: bandages common, first aid kits moderate, med kits rare', per('bandage') > per('aid') * 2 && per('aid') > per('med') * 1.8 && per('med') >= 2 && per('med') <= 9 && per('bandage') >= 40, { bandage: per('bandage'), aid: per('aid'), med: per('med') }]);
  rows.push(['loot places: med kits mostly inside buildings / caches', (T.med?.indoor ?? 0) >= (T.med?.street ?? 0) * 4, T.med]);
  rows.push(['loot: level 1 backpacks common, level 3 rare', per('pack1') > per('pack2') && per('pack2') > per('pack3') * 1.5 && per('pack1') >= 6 && per('pack3') >= 0.5 && per('pack3') <= 4, { pack1: per('pack1'), pack2: per('pack2'), pack3: per('pack3') }]);
  report(rows);
  if (errors.length) { console.log('browser errors:', errors.slice(0, 6).join('\n')); fails.push('browser errors (part 2)'); }
  await browser.close();
}

// ------------------------------------------------------------------ part 3: inventory with a real keyboard and mouse
if (!skipReal) {
  const { browser, page, errors } = await launch({ fullBrowser: true });
  await openGame(page);
  await page.waitForTimeout(1200);
  const st = () => page.evaluate(() => { const g = window.__DARB__.game, p = g.player; return { phase: g.phase, locked: !!document.pointerLockElement, paused: g.paused, menu: window.__DARB__.menus.visible, inv: g.inventoryOpen, invShown: document.querySelector('.inv').classList.contains('on'), use: p.useItem, hp: Math.round(p.hp), items: { ...p.items }, cell: p.ammo.cell, time: g.time, z: p.pos.z, x: p.pos.x, pack: p.pack }; });
  await page.click('.start .cta');
  await page.waitForFunction(() => window.__DARB__.game.phase === 'play', null, { timeout: 60000 });
  await page.evaluate(() => { const g = window.__DARB__.game, p = g.player; const { makeWeapon } = window.__DARB__.api; g.invulnerable = true; g.botAimHandicap = 50;
    for (const b of g.match.bots) if (b.alive && b.pos.distanceTo(p.pos) < 60) b.teleport(p.pos.x + 110 * (p.pos.x > 0 ? -1 : 1), b.pos.y + 0.3, b.pos.z, 0);
    p.giveWeapon(makeWeapon('carbine')); p.addAmmo('cell', 90); p.setPack(1); p.giveItem('bandage', 3); p.giveItem('aid', 1); p.hp = 40; });
  await page.waitForTimeout(300);
  const rows = [];
  const a = await st();
  rows.push(['real input: playing with the pointer locked', a.phase === 'play' && a.locked && !a.inv, a]);
  await page.keyboard.press('Tab'); await page.waitForTimeout(450);
  const b = await st();
  rows.push(['real input: Tab opens the inventory, releases the pointer and does not pause', b.inv && b.invShown && !b.locked && !b.paused && b.menu === null && b.time > a.time + 0.2, b]);
  await page.keyboard.down('KeyW'); await page.waitForTimeout(700); await page.keyboard.up('KeyW');
  const c = await st();
  rows.push(['real input: W still walks with the inventory open', Math.hypot(c.x - b.x, c.z - b.z) > 0.8 && c.inv, { moved: +Math.hypot(c.x - b.x, c.z - b.z).toFixed(2) }]);
  await page.click('.inv .irow[data-id="bandage"] button[data-act="use"]'); await page.waitForTimeout(300);
  const d = await st();
  rows.push(['real input: a mouse click on Use starts the bandage', d.use === 'bandage' && d.inv && !d.paused, d]);
  await page.waitForTimeout(2100);
  const e = await st();
  rows.push(['real input: ...and it completes (40 -> 55, 3 -> 2)', e.hp === 55 && e.items.bandage === 2 && e.use === null, e]);
  await page.click('.inv .irow[data-id="cell"] button[data-act="drop"]'); await page.waitForTimeout(300);
  const f = await st();
  rows.push(['real input: a mouse click on Drop puts 30 pulse cells down', f.cell === 60, f]);
  await page.keyboard.press('Tab'); await page.waitForTimeout(500);
  const h = await st();
  rows.push(['real input: Tab closes the inventory and the pointer is locked again, still not paused', !h.inv && !h.invShown && h.locked && !h.paused && h.menu === null, h]);
  await page.keyboard.press('Digit3'); await page.waitForTimeout(300);
  const i = await st();
  await page.mouse.down(); await page.waitForTimeout(250); await page.mouse.up(); await page.waitForTimeout(100);
  const j = await st();
  rows.push(['real input: key 3 starts a bandage and a real mouse click (fire) cancels it, bandage kept', i.use === 'bandage' && j.use === null && j.items.bandage === 2 && j.hp === 55, { i: i.use, j }]);
  await page.keyboard.press('Tab'); await page.waitForTimeout(400);
  await page.mouse.click(1100, 300); await page.waitForTimeout(500); // a click on the game itself
  const k = await st();
  rows.push(['real input: clicking the game closes the inventory and takes the pointer back', !k.inv && k.locked && !k.paused, k]);
  report(rows);
  if (errors.length) { console.log('browser errors:', errors.slice(0, 6).join('\n')); fails.push('browser errors (part 3)'); }
  await browser.close();
}

console.log(fails.length ? `items test: FAIL — ${fails.length} failed: ${fails.join(' | ')}` : 'items test: PASS');
process.exit(fails.length ? 1 : 0);
