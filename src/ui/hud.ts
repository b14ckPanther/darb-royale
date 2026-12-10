import * as THREE from 'three';
import type { Game } from '../game/game';
import { AMMO_INFO, type AmmoType } from '../game/weapons';
import { HEALS, HEAL_IDS, ICONS, PACKS, ammoWeight, healUsable, hex, type HealId } from '../game/items';
import { ISLAND, LOTS, PLAZA, PROMENADE, ROADS_X, ROADS_Z } from '../world/layout';
import { PLAZA_NAME, STREETS } from '../config/projects';
import { fmtTime, clamp } from '../core/math';

const el = (tag: string, cls = '', html = ''): HTMLElement => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};

const MAP_PX_PER_M = 2;
const MAP_HALF = 160; // metres covered by the static map layer from the origin

/** In-match HUD. Reads game state every frame; transient feedback arrives through explicit calls. */
export class Hud {
  root: HTMLElement;
  private xhair: HTMLElement;
  private xh: Record<'t' | 'b' | 'l' | 'r', HTMLElement>;
  private scope: HTMLElement;
  private hitm: HTMLElement;
  private hpBar: HTMLElement; private hpLag: HTMLElement; private hpNum: HTMLElement; private hpWrap: HTMLElement;
  private arBar: HTMLElement; private arLag: HTMLElement; private arNum: HTMLElement;
  private packFill: HTMLElement; private packNum: HTMLElement; private packName: HTMLElement;
  private quick: Record<HealId, { root: HTMLElement; count: HTMLElement; key: HTMLElement }> = {} as any;
  private wname: HTMLElement; private wkind: HTMLElement; private mag: HTMLElement; private res: HTMLElement;
  private slots: HTMLElement[] = [];
  private reload: HTMLElement; private reloadFill: HTMLElement;
  private useRing: HTMLElement; private useArc: SVGCircleElement; private useName: HTMLElement; private useTime: HTMLElement; private useIcon: HTMLElement;
  private deny: HTMLElement; private denyT = 0;
  private inv: HTMLElement; private invBody: HTMLElement; private invSig = '';
  /** Row highlighted in the inventory (gamepad navigation). */
  invSel = 0;
  inventoryOpen = false;
  private zone: HTMLElement; private zs: HTMLElement; private zt: HTMLElement; private zl: HTMLElement;
  private aliveN: HTMLElement; private killsN: HTMLElement;
  private feedEl: HTMLElement;
  private prompt: HTMLElement;
  private announceEl: HTMLElement;
  private picks: HTMLElement;
  private warn: HTMLElement;
  private speedo: HTMLElement; private speedN: HTMLElement; private carHp: HTMLElement;
  private fpsEl: HTMLElement;
  private mapCanvas: HTMLCanvasElement; private mapCtx: CanvasRenderingContext2D; private mapCap: HTMLElement;
  private mapStatic: HTMLCanvasElement;
  private compass: HTMLCanvasElement; private compassCtx: CanvasRenderingContext2D;
  private dnums: { el: HTMLElement; t: number; pos: THREE.Vector3; vy: number }[] = [];
  private dmgDirs: { el: HTMLElement; t: number; from: THREE.Vector3 }[] = [];
  private pings: { x: number; z: number; t: number }[] = [];
  private mapTimer = 0;
  private cache: Record<string, string | number> = {};
  private v = new THREE.Vector3();
  showFps = false;
  bigMap = false;
  private bigMapEl: HTMLElement; private bigCanvas: HTMLCanvasElement;

  constructor(parent: HTMLElement, private game: Game) {
    const r = (this.root = el('div', 'hud'));
    parent.appendChild(r);

    this.xhair = el('div', 'xhair', '<i class="t"></i><i class="b"></i><i class="l"></i><i class="r"></i><i class="dot"></i>');
    this.xh = { t: this.xhair.children[0] as HTMLElement, b: this.xhair.children[1] as HTMLElement, l: this.xhair.children[2] as HTMLElement, r: this.xhair.children[3] as HTMLElement };
    this.scope = el('div', 'scope', '<b></b>');
    this.hitm = el('div', 'hitm', '<i></i><i></i><i></i><i></i>');
    r.append(this.scope, this.xhair, this.hitm);

    const vit = el('div', 'vitals panel', `
      <div class="vrow"><div class="vico ar"></div><div class="bar ar seg"><u></u><i></i></div><div class="vnum">0</div></div>
      <div class="vrow"><div class="vico hp"></div><div class="bar"><u></u><i></i><s></s></div><div class="vnum">100</div></div>
      <div class="packline">${ICONS.pack}<span class="pname">No backpack</span><div class="pbar"><i></i></div><span class="pnum">0/60</span></div>`);
    const bars = vit.querySelectorAll('.bar');
    this.arBar = bars[0].querySelector('i')!; this.arLag = bars[0].querySelector('u')!;
    this.hpWrap = bars[1] as HTMLElement; this.hpBar = bars[1].querySelector('i')!; this.hpLag = bars[1].querySelector('u')!;
    const nums = vit.querySelectorAll('.vnum');
    this.arNum = nums[0] as HTMLElement; this.hpNum = nums[1] as HTMLElement;
    this.packFill = vit.querySelector('.pbar i')!; this.packNum = vit.querySelector('.pnum')!; this.packName = vit.querySelector('.pname')!;
    r.append(vit);

    // quick-use bar: the three healing items with their counts and keys
    const quick = el('div', 'quick');
    for (const id of HEAL_IDS) {
      const h = HEALS[id];
      const q = el('div', 'qslot panel', `<i class="qfill"></i>${ICONS[id]}<b>0</b><kbd>${h.key}</kbd><span>${h.name}</span>`);
      q.dataset.item = id;
      q.style.setProperty('--c', hex(h.color));
      quick.append(q);
      this.quick[id] = { root: q, count: q.querySelector('b')!, key: q.querySelector('kbd')! };
    }
    quick.append(el('div', 'qhint', '<kbd>Q</kbd> best &nbsp;<kbd>Tab</kbd> pack'));
    r.append(quick);

    const wp = el('div', 'weapon panel', `
      <div class="wname">Unarmed</div><div class="wkind">Find a weapon</div>
      <div class="ammo"><span class="mag">–</span><span class="res">–</span></div>
      <div class="slots"><div class="slot"><em>1</em><span>Empty</span></div><div class="slot"><em>2</em><span>Empty</span></div></div>`);
    this.wname = wp.querySelector('.wname')!; this.wkind = wp.querySelector('.wkind')!;
    this.mag = wp.querySelector('.mag')!; this.res = wp.querySelector('.res')!;
    wp.querySelectorAll('.slot').forEach((s) => this.slots.push(s as HTMLElement));
    r.append(wp);

    this.reload = el('div', 'reload', '<i></i><span>RELOADING</span>');
    this.reloadFill = this.reload.querySelector('i')!;
    // item use: a ring round the crosshair that fills as the use runs, with the item and the seconds left under it
    this.useRing = el('div', 'use-ring', `<svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="44"/><circle class="arc" cx="50" cy="50" r="44" pathLength="100" stroke-dasharray="0 100"/></svg>
      <div class="uico"></div><div class="ulabel"><b></b><span></span></div><div class="uhint">Fire or sprint cancels</div>`);
    this.useArc = this.useRing.querySelector('.arc')!;
    this.useIcon = this.useRing.querySelector('.uico')!;
    this.useName = this.useRing.querySelector('.ulabel b')!; this.useTime = this.useRing.querySelector('.ulabel span')!;
    this.deny = el('div', 'deny');
    r.append(this.reload, this.useRing, this.deny);

    // inventory screen (Tab)
    this.inv = el('div', 'inv panel', `<header><h2>Inventory</h2><span class="ihint"><kbd>Tab</kbd> close &nbsp;·&nbsp; you can still move</span></header><div class="ibody"></div>`);
    this.invBody = this.inv.querySelector('.ibody')!;
    // Buttons act on press, not on click: the list is redrawn whenever a count changes, and a redraw between press and
    // release would swallow a click.
    this.inv.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      this.invAct((e.target as HTMLElement).closest('button'));
    });
    this.inv.addEventListener('mouseover', (e) => {
      const row = (e.target as HTMLElement).closest('.irow') as HTMLElement | null;
      if (row && row.dataset.row) { this.invSel = Number(row.dataset.row); this.applySel(); }
    });
    r.append(this.inv);

    const top = el('div', 'top', '<div class="compass"><canvas width="1040" height="52"></canvas></div><div class="zone panel"><span class="zs">Zone</span><span class="zt">–:––</span><span class="zl">Stand by</span></div>');
    this.compass = top.querySelector('canvas')!;
    this.compassCtx = this.compass.getContext('2d')!;
    this.zone = top.querySelector('.zone')!; this.zs = top.querySelector('.zs')!; this.zt = top.querySelector('.zt')!; this.zl = top.querySelector('.zl')!;
    r.append(top);

    const alive = el('div', 'alive', '<div class="cell panel"><div class="n">13</div><div class="k">Alive</div></div><div class="cell panel"><div class="n">0</div><div class="k">Kills</div></div>');
    const ns = alive.querySelectorAll('.n');
    this.aliveN = ns[0] as HTMLElement; this.killsN = ns[1] as HTMLElement;
    this.feedEl = el('div', 'feed');
    r.append(alive, this.feedEl);

    const map = el('div', 'map panel', '<canvas width="400" height="400"></canvas><div class="cap"></div>');
    this.mapCanvas = map.querySelector('canvas')!;
    this.mapCtx = this.mapCanvas.getContext('2d')!;
    this.mapCap = map.querySelector('.cap')!;
    r.append(map);
    this.mapStatic = this.buildStaticMap();

    this.bigMapEl = el('div', 'bigmap', '<canvas width="1200" height="1200"></canvas>');
    this.bigCanvas = this.bigMapEl.querySelector('canvas')!;
    r.append(this.bigMapEl);

    this.prompt = el('div', 'prompt panel');
    this.announceEl = el('div', 'announce', '<div class="a1"></div><div class="a2"></div>');
    this.picks = el('div', 'picks');
    this.warn = el('div', 'warn panel', 'Outside the zone — get to the gold wall');
    this.speedo = el('div', 'speedo panel', '<div class="sp">0</div><div class="un">KM/H</div><div class="hpbar"><i></i></div>');
    this.speedN = this.speedo.querySelector('.sp')!; this.carHp = this.speedo.querySelector('.hpbar i')!;
    this.fpsEl = el('div', 'fpsd');
    r.append(this.prompt, this.announceEl, this.picks, this.warn, this.speedo, this.fpsEl);

    for (let i = 0; i < 14; i++) {
      const d = el('div', 'dnum');
      r.append(d);
      this.dnums.push({ el: d, t: 0, pos: new THREE.Vector3(), vy: 0 });
    }
    for (let i = 0; i < 4; i++) {
      const d = el('div', 'dmgdir', '<i></i>');
      r.append(d);
      this.dmgDirs.push({ el: d, t: 0, from: new THREE.Vector3() });
    }
  }

  setVisible(on: boolean) {
    this.root.classList.toggle('on', on);
  }

  /** A short refusal / information line under the crosshair ("Pack full 58/60 ..."). */
  notice(text: string) {
    this.deny.textContent = text;
    this.deny.classList.add('on');
    this.denyT = 2.4;
  }

  // ---------------------------------------------------------------- inventory

  setInventory(open: boolean) {
    this.inventoryOpen = open;
    this.inv.classList.toggle('on', open);
    this.root.classList.toggle('inv-open', open); // the panel lies over the vitals and quick bar: they step aside
    this.invSig = '';
    if (open) this.renderInventory();
  }

  private invAct(b: HTMLButtonElement | null) {
    if (!b || b.disabled) return;
    const row = b.closest('.irow') as HTMLElement | null;
    if (!row) return;
    this.game.inventoryAction(b.dataset.act as 'use' | 'drop' | 'equip', row.dataset.kind as 'weapon' | 'ammo' | 'heal' | 'pack', row.dataset.id ?? '');
    this.renderInventory();
  }

  private applySel() {
    this.invBody.querySelectorAll<HTMLElement>('.irow[data-row]').forEach((r) => r.classList.toggle('sel', Number(r.dataset.row) === this.invSel));
  }

  /** Move the highlighted row (gamepad). */
  inventoryMove(d: number) {
    const n = this.invBody.querySelectorAll('.irow[data-row]').length;
    if (n) this.invSel = (this.invSel + d + n) % n;
    this.applySel();
  }

  /** Press a button of the highlighted row (gamepad): 'use' also stands for a weapon's Equip. */
  inventoryPress(act: 'use' | 'drop') {
    const row = this.invBody.querySelector(`.irow[data-row="${this.invSel}"]`);
    const b = row?.querySelector<HTMLButtonElement>(act === 'use' ? 'button[data-act="use"], button[data-act="equip"]' : 'button[data-act="drop"]');
    this.invAct(b ?? null);
  }

  private renderInventory() {
    const p = this.game.player;
    const load = Math.ceil(p.load - 1e-6), cap = p.capacity;
    const sig = JSON.stringify([p.weapons.map((w) => (w ? [w.def.id, w.gilded, w.mag] : 0)), p.slot, p.ammo, p.items, p.pack, load, Math.round(p.armor), Math.ceil(p.hp),
      HEAL_IDS.map((id) => healUsable(id, p.hp)), p.useItem, !!p.vehicle]);
    if (sig === this.invSig) return;
    this.invSig = sig;
    let row = 0;
    const btn = (act: string, label: string, off = false, title = '') => `<button data-act="${act}"${off ? ' disabled' : ''}${title ? ` title="${title}"` : ''}>${label}</button>`;
    const line = (kind: string, id: string, cls: string, body: string, actions: string) => {
      const n = actions ? row++ : -1;
      return `<div class="irow ${cls}" data-kind="${kind}" data-id="${id}"${n >= 0 ? ` data-row="${n}"` : ''}>${body}<div class="iact">${actions}</div></div>`;
    };
    const pk = PACKS[p.pack];
    const over = load > cap;
    let html = `<section><h3>Backpack</h3>${line('pack', '', p.pack ? '' : 'none', `<div class="iico" style="color:${hex(pk.color)}">${ICONS.pack}</div>
      <div class="iname"><b>${pk.name}</b><span>${p.pack ? `Level ${p.pack} of 3` : 'Bare hands · find a backpack to carry more'}</span></div>
      <div class="icap${over ? ' over' : ''}"><div class="cbar"><i style="width:${Math.min(100, (load / cap) * 100)}%"></i></div><b>${load} / ${cap}</b><span>carried</span></div>`,
      p.pack ? btn('drop', 'Drop') : '')}</section>`;

    html += '<section><h3>Weapons</h3>';
    for (let i = 0; i < 2; i++) {
      const w = p.weapons[i];
      html += w
        ? line('weapon', String(i), i === p.slot ? 'active' : '', `<div class="iico" style="color:${hex(w.def.color)}">${ICONS.weapon}</div>
          <div class="iname"><b>${w.gilded ? 'Gilded ' : ''}${w.def.name}</b><span>${w.def.kind} · ${AMMO_INFO[w.def.ammoType].name}</span></div>
          <div class="icount"><b>${w.mag}</b><span>/ ${p.ammo[w.def.ammoType]}</span></div>`,
          (i === p.slot ? '<em>In hand</em>' : btn('equip', 'Equip')) + btn('drop', 'Drop'))
        : line('weapon', String(i), 'none', `<div class="iico">${ICONS.weapon}</div><div class="iname"><b>Slot ${i + 1} empty</b><span>Weapons do not use carry space</span></div>`, '');
    }
    html += '</section><section><h3>Ammunition</h3>';
    for (const t of Object.keys(p.ammo) as AmmoType[]) {
      const n = p.ammo[t], a = AMMO_INFO[t];
      const wt = Math.round(n * ammoWeight(t) * 10) / 10;
      html += line('ammo', t, n ? '' : 'none', `<div class="iico" style="color:${hex(a.color)}">${ICONS.ammo}</div>
        <div class="iname"><b>${a.name}</b><span>${n ? `${wt} carry` : 'None'}</span></div><div class="icount"><b>${n}</b></div>`,
        n ? btn('drop', `Drop ${Math.min(n, a.pack)}`) : '');
    }
    const hp = Math.ceil(p.hp);
    html += `</section><section><h3>Healing</h3><div class="ihp"><span>Health</span><div class="cbar hp"><i style="width:${hp}%"></i><u></u></div><b>${hp}</b></div>`;
    for (const id of HEAL_IDS) {
      const h = HEALS[id], n = p.items[id];
      const using = p.useItem === id;
      const ok = healUsable(id, p.hp) && !p.vehicle;
      html += line('heal', id, `${n ? '' : 'none'}${using ? ' using' : ''}`, `<div class="iico" style="color:${hex(h.color)}">${ICONS[id]}</div>
        <div class="iname"><b>${h.name}</b><span>${h.rule} · ${h.time.toFixed(1)} s · ${h.weight} carry each</span></div><div class="icount"><b>${n}</b><kbd>${h.key}</kbd></div>`,
        n ? btn('use', using ? 'Cancel' : 'Use', !ok && !using, ok ? '' : `Health is already ${h.cap} or more`) + btn('drop', 'Drop') : '');
    }
    html += `</section><section><h3>Armor</h3>${line('armor', '', p.armor > 0 ? '' : 'none', `<div class="iico" style="color:#8fe6ff">${ICONS.armor}</div>
      <div class="iname"><b>Aegis armor</b><span>Worn · absorbs damage before health · no carry space</span></div>
      <div class="icap"><div class="cbar ar"><i style="width:${Math.round(p.armor)}%"></i></div><b>${Math.round(p.armor)} / ${p.maxArmor}</b></div>`, '')}</section>`;
    this.invBody.innerHTML = html;
    if (this.invSel >= row) this.invSel = Math.max(0, row - 1);
    this.applySel();
  }

  private set(node: HTMLElement, key: string, value: string | number, prop: 'text' | 'width' | 'class' = 'text') {
    if (this.cache[key] === value) return;
    this.cache[key] = value;
    if (prop === 'text') node.textContent = String(value);
    else if (prop === 'width') node.style.width = `${value}%`;
    else node.className = String(value);
  }

  // ---------------------------------------------------------------- transient feedback

  hitMarker(kind: 'hit' | 'head' | 'armor' | 'kill') {
    const h = this.hitm;
    h.className = `hitm ${kind === 'hit' ? '' : kind}`;
    void h.offsetWidth;
    h.classList.add('play');
  }

  damageNumber(pos: THREE.Vector3, amount: number, head: boolean, armor: boolean) {
    let d = this.dnums[0];
    for (const x of this.dnums) if (x.t < d.t) d = x;
    d.t = 0.75;
    d.pos.copy(pos);
    d.pos.x += (Math.random() - 0.5) * 0.5;
    d.pos.z += (Math.random() - 0.5) * 0.5;
    d.pos.y += 0.2 + Math.random() * 0.3;
    d.vy = 1.2;
    d.el.textContent = String(Math.max(1, Math.round(amount)));
    d.el.className = `dnum ${head ? 'head' : armor ? 'armor' : ''}`;
  }

  damageFrom(from: THREE.Vector3) {
    let d = this.dmgDirs[0];
    for (const x of this.dmgDirs) if (x.t < d.t) d = x;
    d.t = 1.1;
    d.from.copy(from);
  }

  feed(html: string, me = false) {
    const d = el('div', me ? 'me' : '', html);
    this.feedEl.prepend(d);
    while (this.feedEl.children.length > 6) this.feedEl.lastElementChild!.remove();
    setTimeout(() => d.classList.add('out'), 5200);
    setTimeout(() => d.remove(), 5900);
  }

  announce(text: string, sub = '', tone: 'gold' | 'danger' | 'mint' = 'gold') {
    const a = this.announceEl;
    (a.children[0] as HTMLElement).textContent = text;
    (a.children[1] as HTMLElement).textContent = sub;
    a.className = `announce ${tone === 'gold' ? '' : tone}`;
    void a.offsetWidth;
    a.classList.add('play');
  }

  pickup(label: string, color: number) {
    const d = el('div', '', label);
    d.style.color = `#${color.toString(16).padStart(6, '0')}`;
    this.picks.prepend(d);
    while (this.picks.children.length > 4) this.picks.lastElementChild!.remove();
    setTimeout(() => d.remove(), 2200);
  }

  setPrompt(html: string | null) {
    if (this.cache.prompt === (html ?? '')) return;
    this.cache.prompt = html ?? '';
    if (html) this.prompt.innerHTML = html;
    this.prompt.classList.toggle('on', !!html);
  }

  /** Enemy fire shows briefly on the minimap. */
  ping(x: number, z: number) {
    this.pings.push({ x, z, t: 1.6 });
    if (this.pings.length > 24) this.pings.shift();
  }

  reset() {
    this.feedEl.innerHTML = '';
    this.picks.innerHTML = '';
    this.pings.length = 0;
    for (const d of this.dnums) { d.t = 0; d.el.style.opacity = '0'; }
    for (const d of this.dmgDirs) { d.t = 0; d.el.style.opacity = '0'; }
    this.announceEl.classList.remove('play');
    this.deny.classList.remove('on');
    this.denyT = 0;
    this.setPrompt(null);
  }

  // ---------------------------------------------------------------- per-frame

  update(dt: number) {
    const g = this.game;
    const p = g.player;
    const cam = g.engine.camera;
    const w = p.weapon;
    const inCar = !!p.vehicle;

    // crosshair gap follows the real spread cone
    const scoped = !!w && w.def.scope && g.cam.aim > 0.75;
    const spread = g.combat.spread(p);
    const pxPerRad = (window.innerHeight / 2) / Math.tan((cam.fov * Math.PI) / 360);
    const gap = clamp(spread * pxPerRad, 3, 90) + 2;
    this.xh.t.style.top = `${-gap - 9}px`;
    this.xh.b.style.top = `${gap}px`;
    this.xh.l.style.left = `${-gap - 9}px`;
    this.xh.r.style.left = `${gap}px`;
    this.set(this.xhair, 'xh', `xhair ${w && !inCar ? '' : 'unarmed'} ${scoped || (inCar && !g.cam.firstPerson) ? 'scoped' : ''}`, 'class');
    this.scope.classList.toggle('on', scoped);

    // vitals
    this.set(this.hpBar, 'hp', Math.round(p.hp), 'width');
    this.set(this.hpLag, 'hpl', Math.round(p.hp), 'width');
    this.set(this.hpNum, 'hpn', Math.ceil(p.hp));
    this.set(this.hpWrap, 'hpc', `bar ${p.hp <= 30 ? 'low' : ''}`, 'class');
    this.set(this.arBar, 'ar', Math.round(p.armor), 'width');
    this.set(this.arLag, 'arl', Math.round(p.armor), 'width');
    this.set(this.arNum, 'arn', Math.ceil(p.armor));
    // backpack line + quick-use bar
    const load = Math.ceil(p.load - 1e-6), cap = p.capacity;
    this.set(this.packName, 'pkn', p.pack ? `${PACKS[p.pack].name} · Lv ${p.pack}` : 'No backpack');
    this.set(this.packNum, 'pkl', `${load}/${cap}`);
    this.set(this.packFill, 'pkf', Math.min(100, Math.round((load / cap) * 100)), 'width');
    const pad = g.input.usingGamepad;
    for (const id of HEAL_IDS) {
      const q = this.quick[id];
      const n = p.items[id];
      this.set(q.count, `q${id}`, n);
      this.set(q.key, `qk${id}`, pad ? HEALS[id].pad : HEALS[id].key);
      this.set(q.root, `qc${id}`, `qslot panel${n ? '' : ' none'}${p.useItem === id ? ' using' : ''}${n && !healUsable(id, p.hp) ? ' full' : ''}`, 'class');
    }

    // weapon panel
    if (w) {
      this.set(this.wname, 'wn', `${w.gilded ? 'Gilded ' : ''}${w.def.name}`);
      this.set(this.wkind, 'wk', `${w.def.kind} · ${AMMO_INFO[w.def.ammoType].name}`);
      this.set(this.mag, 'mag', w.mag);
      this.set(this.mag, 'magc', `mag ${w.mag <= Math.ceil(w.def.mag * 0.25) ? 'low' : ''}`, 'class');
      this.set(this.res, 'res', p.ammo[w.def.ammoType]);
    } else {
      this.set(this.wname, 'wn', 'Unarmed');
      this.set(this.wkind, 'wk', 'Find a weapon');
      this.set(this.mag, 'mag', '–');
      this.set(this.res, 'res', '–');
    }
    for (let i = 0; i < 2; i++) {
      const sw = p.weapons[i];
      this.set(this.slots[i].children[1] as HTMLElement, `s${i}`, sw ? sw.def.name : 'Empty');
      this.set(this.slots[i], `sc${i}`, `slot ${i === p.slot && sw ? 'on' : ''}`, 'class');
    }
    const reloading = p.reloadLeft > 0;
    this.reload.classList.toggle('on', reloading);
    if (reloading) this.reloadFill.style.width = `${(1 - p.reloadLeft / p.reloadDur) * 100}%`;
    const using = p.useItem;
    this.useRing.classList.toggle('on', !!using);
    if (using) {
      const f = p.useProgress * 100;
      this.useArc.setAttribute('stroke-dasharray', `${f.toFixed(1)} 100`);
      this.set(this.useName, 'un', HEALS[using].name);
      this.set(this.useTime, 'ut', `${Math.max(0, p.useLeft).toFixed(1)} s`);
      if (this.cache.uico !== using) {
        this.cache.uico = using;
        this.useIcon.innerHTML = ICONS[using];
        this.useRing.style.setProperty('--c', hex(HEALS[using].color));
      }
    }
    if (this.denyT > 0) {
      this.denyT -= dt;
      if (this.denyT <= 0) this.deny.classList.remove('on');
    }
    if (this.inventoryOpen) this.renderInventory();

    // zone + counts
    const z = g.zone;
    if (z) {
      this.set(this.zs, 'zs', z.stage >= z.stageCount ? 'Final zone' : `Zone ${Math.min(z.stage + 1, z.stageCount)}/${z.stageCount}`);
      this.set(this.zt, 'zt', z.state === 'done' ? '0:00' : fmtTime(z.timer));
      this.set(this.zl, 'zl', z.state === 'hold' ? 'Until it closes' : z.state === 'shrink' ? 'Closing' : 'Closed');
      this.set(this.zone, 'zc', `zone panel ${z.state === 'shrink' ? 'closing' : ''} ${g.playerOutside ? 'out' : ''}`, 'class');
    } else {
      this.set(this.zs, 'zs', 'Zone');
      this.set(this.zt, 'zt', '–:––');
      this.set(this.zl, 'zl', 'Stand by');
    }
    this.warn.classList.toggle('on', g.playerOutside && p.alive);
    this.set(this.aliveN, 'alive', g.aliveCount);
    this.set(this.killsN, 'kills', p.kills);

    // vehicle
    this.speedo.classList.toggle('on', inCar);
    if (inCar) {
      this.set(this.speedN, 'spd', Math.round(Math.abs(p.vehicle.speed) * 3.6));
      this.carHp.style.width = `${clamp(p.vehicle.hp / p.vehicle.maxHp, 0, 1) * 100}%`;
    }

    // floating damage numbers
    for (const d of this.dnums) {
      if (d.t <= 0) continue;
      d.t -= dt;
      d.pos.y += d.vy * dt;
      d.vy *= 1 - dt * 2;
      this.v.copy(d.pos).project(cam);
      const vis = this.v.z < 1 && d.t > 0;
      d.el.style.opacity = vis ? String(Math.min(1, d.t * 3)) : '0';
      if (vis) d.el.style.transform = `translate(${((this.v.x + 1) / 2) * window.innerWidth}px, ${((1 - this.v.y) / 2) * window.innerHeight}px) translate(-50%, -50%)`;
    }
    // incoming damage direction
    for (const d of this.dmgDirs) {
      if (d.t <= 0) continue;
      d.t -= dt;
      const ang = Math.atan2(d.from.x - p.pos.x, -(d.from.z - p.pos.z)) + g.cam.yaw;
      d.el.style.opacity = String(Math.max(0, Math.min(1, d.t * 1.6)));
      d.el.style.transform = `rotate(${ang}rad)`;
    }

    this.drawCompass();
    this.mapTimer -= dt;
    for (const pg of this.pings) pg.t -= dt;
    if (this.mapTimer <= 0) {
      this.mapTimer = 0.05;
      this.drawMap(this.mapCtx, 400, p.vehicle ? 105 : 72, p.pos.x, p.pos.z);
      this.set(this.mapCap, 'cap', g.locationName(p.pos));
      this.bigMapEl.classList.toggle('on', this.bigMap);
      if (this.bigMap) this.drawMap(this.bigCanvas.getContext('2d')!, 1200, 150, 0, -12, true);
    }
    if (this.showFps) this.set(this.fpsEl, 'fps', `${Math.round(g.engine.fps)} fps · ${g.engine.info.calls} calls · ${(g.engine.info.triangles / 1000).toFixed(0)}k tris · res ${g.engine.resScale.toFixed(2)}`);
    else this.set(this.fpsEl, 'fps', '');
  }

  // ---------------------------------------------------------------- compass

  private drawCompass() {
    const c = this.compassCtx;
    const W = 1040, H = 52;
    const bearing = ((-this.game.cam.yaw * 180) / Math.PI % 360 + 360) % 360;
    const key = Math.round(bearing * 2);
    if (this.cache.compass === key) return;
    this.cache.compass = key;
    c.clearRect(0, 0, W, H);
    const pxPerDeg = 5.2;
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    for (let d = Math.floor((bearing - 105) / 15) * 15; d <= bearing + 105; d += 15) {
      const x = W / 2 + (d - bearing) * pxPerDeg;
      const n = ((d % 360) + 360) % 360;
      const major = n % 90 === 0, mid = n % 45 === 0;
      c.fillStyle = major ? '#ffe6b0' : 'rgba(233,226,200,0.55)';
      c.fillRect(x - 1, 0, 2, major ? 16 : mid ? 12 : 7);
      if (major || mid) {
        c.font = `${major ? 30 : 22}px 'DIN Condensed','Avenir Next Condensed','Arial Narrow',sans-serif`;
        const label = ({ 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' } as Record<number, string>)[n];
        c.fillText(label, x, 46);
      } else if (n % 30 === 0) {
        c.font = `18px 'DIN Condensed','Avenir Next Condensed','Arial Narrow',sans-serif`;
        c.fillStyle = 'rgba(233,226,200,0.4)';
        c.fillText(String(n), x, 44);
      }
    }
    // zone centre marker
    const z = this.game.zone;
    if (z) {
      const p = this.game.player.pos;
      const b = ((Math.atan2(z.nextCenter.x - p.x, -(z.nextCenter.z - p.z)) * 180) / Math.PI + 360) % 360;
      let diff = b - bearing;
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      const x = W / 2 + clamp(diff, -98, 98) * pxPerDeg;
      c.fillStyle = '#ffc45e';
      c.beginPath(); c.moveTo(x, 18); c.lineTo(x - 8, 30); c.lineTo(x + 8, 30); c.closePath(); c.fill();
    }
  }

  // ---------------------------------------------------------------- minimap

  private buildStaticMap(): HTMLCanvasElement {
    const size = MAP_HALF * 2 * MAP_PX_PER_M;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    const X = (x: number) => (x + MAP_HALF) * MAP_PX_PER_M, S = (m: number) => m * MAP_PX_PER_M;
    g.fillStyle = '#04120e';
    g.fillRect(0, 0, size, size);
    // water texture
    g.strokeStyle = 'rgba(40,110,90,0.25)';
    g.lineWidth = 1;
    for (let y = 0; y < size; y += 10) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(size, y + 0.5); g.stroke(); }
    // island (roads colour) then lots
    g.fillStyle = '#16241f';
    g.fillRect(X(ISLAND.x0), X(ISLAND.z0), S(ISLAND.x1 - ISLAND.x0), S(ISLAND.z1 - ISLAND.z0));
    g.fillStyle = '#1d4335';
    for (const l of LOTS) g.fillRect(X(l.x0), X(l.z0), S(l.x1 - l.x0), S(l.z1 - l.z0));
    g.fillStyle = '#26584a';
    g.fillRect(X(PLAZA.x0), X(PLAZA.z0), S(PLAZA.x1 - PLAZA.x0), S(PLAZA.z1 - PLAZA.z0));
    g.fillStyle = '#1d4335';
    g.fillRect(X(PROMENADE.x0), X(PROMENADE.z0), S(PROMENADE.x1 - PROMENADE.x0), S(PROMENADE.z1 - PROMENADE.z0));
    // piers
    g.fillStyle = '#4a3f2c';
    for (const px of [-78, 62]) g.fillRect(X(px - 2.75), X(ISLAND.z1), S(5.5), S(27));
    g.strokeStyle = 'rgba(255,196,94,0.5)';
    g.lineWidth = 2;
    g.strokeRect(X(ISLAND.x0), X(ISLAND.z0), S(ISLAND.x1 - ISLAND.x0), S(ISLAND.z1 - ISLAND.z0));
    // buildings
    const d = this.game.district;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const b of d.buildings) {
      const hexc = '#' + b.project.accent.toString(16).padStart(6, '0');
      g.fillStyle = '#2a5a49';
      g.strokeStyle = hexc;
      g.lineWidth = 2.5;
      const outline = b.outline;
      g.beginPath();
      if (outline && outline.length > 2) {
        outline.forEach(([x, z], i) => (i === 0 ? g.moveTo(X(x), X(z)) : g.lineTo(X(x), X(z))));
        g.closePath();
      } else g.rect(X(b.x0), X(b.z0), S(b.x1 - b.x0), S(b.z1 - b.z0));
      g.fill(); g.stroke();
      g.fillStyle = hexc;
      g.globalAlpha = 0.22;
      g.fill();
      g.globalAlpha = 1;
      g.fillStyle = '#fff6dc';
      g.font = `bold 13px 'Avenir Next Condensed','Arial Narrow',sans-serif`;
      g.fillText(b.project.short.toUpperCase(), X(b.center.x), X(b.center.z) + 1);
    }
    // street names
    g.fillStyle = 'rgba(233,226,200,0.62)';
    g.font = `9px 'Avenir Next Condensed','Arial Narrow',sans-serif`;
    const street = (name: string, x: number, z: number, vertical: boolean) => {
      g.save();
      g.translate(X(x), X(z));
      if (vertical) g.rotate(-Math.PI / 2);
      g.fillText(name.toUpperCase().split('').join('\u200a'), 0, 0);
      g.restore();
    };
    for (const z of [-86, 47]) { street(STREETS.northSouthWest, ROADS_X[0], z, true); street(STREETS.northSouthEast, ROADS_X[1], z, true); }
    for (const x of [-87, 87]) { street(STREETS.eastWestNorth, x, ROADS_Z[0], false); street(STREETS.eastWestMiddle, x, ROADS_Z[1], false); street(STREETS.eastWestSouth, x, ROADS_Z[2], false); }
    street(STREETS.promenade, 0, 88, false);
    street(STREETS.pierWest, -78, 110, true);
    street(STREETS.pierEast, 62, 110, true);
    // the plaza
    g.fillStyle = 'rgba(255,230,176,0.75)';
    g.font = `11px 'Avenir Next Condensed','Arial Narrow',sans-serif`;
    g.fillText(PLAZA_NAME.toUpperCase(), X(PLAZA.cx), X(PLAZA.cz));
    return c;
  }

  private drawMap(c: CanvasRenderingContext2D, size: number, radius: number, cx: number, cz: number, big = false) {
    const g = this.game;
    const scale = size / (radius * 2);
    c.save();
    c.clearRect(0, 0, size, size);
    c.fillStyle = '#04120e';
    c.fillRect(0, 0, size, size);
    const X = (x: number) => (x - cx) * scale + size / 2, Z = (z: number) => (z - cz) * scale + size / 2;
    const st = this.mapStatic;
    c.drawImage(st, X(-MAP_HALF), Z(-MAP_HALF), MAP_HALF * 2 * scale, MAP_HALF * 2 * scale);
    const z = g.zone;
    if (z) {
      // darken outside the current zone
      c.fillStyle = 'rgba(120,40,10,0.42)';
      c.beginPath();
      c.rect(0, 0, size, size);
      c.arc(X(z.center.x), Z(z.center.z), Math.max(0.1, z.radius * scale), 0, Math.PI * 2, true);
      c.fill('evenodd');
      c.strokeStyle = '#ffc45e';
      c.lineWidth = big ? 5 : 3;
      c.shadowColor = '#ffc45e';
      c.shadowBlur = 10;
      c.beginPath(); c.arc(X(z.center.x), Z(z.center.z), Math.max(0.1, z.radius * scale), 0, Math.PI * 2); c.stroke();
      c.shadowBlur = 0;
      if (z.state !== 'done' && z.nextRadius < z.radius - 0.5) {
        c.setLineDash([8, 7]);
        c.strokeStyle = 'rgba(255,255,255,0.85)';
        c.lineWidth = 2;
        c.beginPath(); c.arc(X(z.nextCenter.x), Z(z.nextCenter.z), Math.max(0.1, z.nextRadius * scale), 0, Math.PI * 2); c.stroke();
        c.setLineDash([]);
      }
    }
    // gunfire pings
    for (const pg of this.pings) {
      if (pg.t <= 0) continue;
      c.fillStyle = `rgba(255,106,72,${Math.min(1, pg.t)})`;
      c.beginPath(); c.arc(X(pg.x), Z(pg.z), big ? 7 : 5, 0, Math.PI * 2); c.fill();
    }
    // vehicle
    const v = g.vehicle;
    if (v && !v.destroyed) {
      c.save();
      c.translate(X(v.pos.x), Z(v.pos.z));
      c.rotate(-v.yaw);
      c.fillStyle = '#ffffff';
      c.fillRect(-4, -8, 8, 16);
      c.fillStyle = '#ffc45e';
      c.fillRect(-4, -8, 8, 4);
      c.restore();
    }
    // player arrow
    const p = g.player;
    c.save();
    c.translate(X(p.pos.x), Z(p.pos.z));
    c.rotate(-g.cam.yaw);
    // view cone
    const cone = c.createRadialGradient(0, 0, 0, 0, 0, 60);
    cone.addColorStop(0, 'rgba(255,230,176,0.35)');
    cone.addColorStop(1, 'rgba(255,230,176,0)');
    c.fillStyle = cone;
    c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, 60, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); c.closePath(); c.fill();
    c.fillStyle = '#ffffff';
    c.strokeStyle = '#06100c';
    c.lineWidth = 2;
    const a = big ? 14 : 11;
    c.beginPath(); c.moveTo(0, -a); c.lineTo(a * 0.72, a * 0.8); c.lineTo(0, a * 0.4); c.lineTo(-a * 0.72, a * 0.8); c.closePath();
    c.fill(); c.stroke();
    c.restore();
    c.restore();
  }
}
