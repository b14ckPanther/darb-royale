import * as THREE from 'three';
import type { Game } from '../game/game';
import { AMMO_INFO } from '../game/weapons';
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
  private healPips: HTMLElement[] = [];
  private wname: HTMLElement; private wkind: HTMLElement; private mag: HTMLElement; private res: HTMLElement;
  private slots: HTMLElement[] = [];
  private reload: HTMLElement; private reloadFill: HTMLElement;
  private healRing: HTMLElement; private healFill: HTMLElement;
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
      <div class="vrow"><div class="vico hp"></div><div class="bar"><u></u><i></i></div><div class="vnum">100</div></div>
      <div class="heals"><b></b><b></b><b></b><b></b><span>MEND GEL</span><kbd>Q</kbd></div>`);
    const bars = vit.querySelectorAll('.bar');
    this.arBar = bars[0].querySelector('i')!; this.arLag = bars[0].querySelector('u')!;
    this.hpWrap = bars[1] as HTMLElement; this.hpBar = bars[1].querySelector('i')!; this.hpLag = bars[1].querySelector('u')!;
    const nums = vit.querySelectorAll('.vnum');
    this.arNum = nums[0] as HTMLElement; this.hpNum = nums[1] as HTMLElement;
    vit.querySelectorAll('.heals b').forEach((b) => this.healPips.push(b as HTMLElement));
    r.append(vit);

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
    this.healRing = el('div', 'heal-ring', '<i></i><span>MENDING</span>');
    this.healFill = this.healRing.querySelector('i')!;
    r.append(this.reload, this.healRing);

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
    if (this.cache.heals !== p.heals) {
      this.cache.heals = p.heals;
      this.healPips.forEach((b, i) => b.classList.toggle('on', i < p.heals));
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
    const healing = p.healLeft > 0;
    this.healRing.classList.toggle('on', healing);
    if (healing) this.healFill.style.width = `${(1 - p.healLeft / p.healDur) * 100}%`;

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
