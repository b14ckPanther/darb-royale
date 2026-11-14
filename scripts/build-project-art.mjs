// Builds every project image the game uses (signs, screens, plaques, billboards, posters, banners, logos) into
// public/projects/<id>/ from the logos and screenshots in the project folders next to this repo.
//   node scripts/build-project-art.mjs [id ...]
// Text and colors come from src/config/projects.ts; SOURCES below says which original image feeds which slot.
// Only images are read from the other projects — no code is used. Nothing from the excluded projects is referenced.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { PROJECTS } from '../src/config/projects.ts';

const G = path.join(os.homedir(), 'Documents/GitHub');
const P = (...s) => path.join(G, ...s);
const brand = (repo) => ({
  mark: P(repo, 'brand/exports/svg/mark-gold.svg'),
  wordmark: P(repo, 'brand/exports/svg/wordmark-on-dark.svg'),
});

/** Where each image comes from. `design` entries are drawn here from the README because no screenshot exists. */
const SOURCES = {
  'darb-city': {
    mark: P('Darb-City/apps/web/public/brand/darb-mark-480.webp'),
    // screen 1 is the live map redrawn in Darb's identity; the tower carries the identity panel (art)
    screens: [{ design: 'city-map' }, P('Darb-City/packages/tokens/assets/brand/screens/landing-en-wide.webp'), P('Darb-City/packages/tokens/assets/brand/screens/landing-ar-wide.webp')],
    art: { design: 'city-identity' },
    artPos: '16% center',
    billboardArt: true,
  },
  yellowshifts: {
    mark: P('PazShifts/apps/web/public/brand/logomark.png'),
    wordmark: P('MyPortfolio/public/brand/yellowshifts/yellowshifts-logo-light-1000.png'),
    wordmarkOnBlack: true,
    screens: [P('MyPortfolio/public/media/yellowshifts/screens/app-schedule-builder.webp'), P('MyPortfolio/public/media/lite/pazshifts/hours-report-960.webp'), { phone: P('MyPortfolio/public/media/lite/pazshifts/worker-home-540.webp'), caption: 'Clock in by tapping the NFC tag at the counter' }],
  },
  'darb-kinton': { ...brand('darb-kinton'), screens: [{ design: 'kinton' }, P('darb-kinton/brand/concepts/direct-full.png'), P('darb-kinton/brand/concepts/arc-full.png')], art: P('darb-kinton/brand/masters/hero.png') },
  'darb-juryoku': {
    ...brand('darb-juryoku'),
    screens: [P('darb-juryoku/docs/screenshots/phase-02/overlay-match-desktop-dark.png'), P('darb-juryoku/docs/screens/phase-03/live-desktop-dark.png'), P('darb-juryoku/docs/screens/phase-03/day-desktop-dark.png')],
    art: P('darb-juryoku/brand/exports/social/hero-aligned.png'),
  },
  'darb-ki': { ...brand('darb-ki'), screens: [{ design: 'ki' }, P('darb-ki/brand/concepts/watch-full.png'), P('darb-ki/brand/concepts/honeycomb-full.png')], art: P('darb-ki/brand/masters/hero.png') },
  'darb-budokai': {
    ...brand('darb-budokai'),
    screens: ['map', 'battlelog', 'skills', 'quests'].map((n) => P(`darb-budokai/docs/screenshots/phase-03/${n}-desktop.png`)),
    art: P('darb-budokai/brand/exports/social/hero.png'),
  },
  'darb-capsule': { ...brand('darb-capsule'), screens: [{ design: 'capsule' }, P('darb-capsule/brand/concepts/widget-full.png')], art: P('darb-capsule/brand/masters/hero.png') },
  'darb-genki': { ...brand('darb-genki'), screens: [{ design: 'genki' }, P('darb-genki/brand/concepts/mesh-full.png')], art: P('darb-genki/brand/masters/hero.png') },
  'darb-sennin': {
    ...brand('darb-sennin'),
    screens: ['02-verdict-live', '08-boss', '05-today', '11-ranks'].map((n) => P(`darb-sennin/docs/screenshots/phase-03/${n}-desktop-dark.png`)),
    art: P('darb-sennin/brand/exports/social/hero.png'),
  },
  'darb-scouter': {
    mark: { design: 'scouter-mark' },
    screens: [P('darb-scouter/docs/media/radar.png'), P('darb-scouter/docs/media/log.png'), { design: 'scouter' }],
  },
};

const hex = (n) => '#' + n.toString(16).padStart(6, '0');
const url = (f) => pathToFileURL(f).href;
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const STATUS = { live: 'Live', pilot: 'In pilot', 'in-progress': 'In progress', planned: 'In progress' };
const BASE = `*{box-sizing:border-box;margin:0;padding:0}html,body{width:100%;height:100%;overflow:hidden;background:#040806;color:#fbf7ec;
  font-family:'Avenir Next','Helvetica Neue',Arial,sans-serif;-webkit-font-smoothing:antialiased}
  .d{font-family:'DIN Condensed','Avenir Next Condensed','Arial Narrow',sans-serif;text-transform:uppercase}
  .s{font-family:'Iowan Old Style','Palatino','Georgia',serif}
  img{display:block}`;

// ---------------------------------------------------------------- designed visuals (no screenshot exists)

const scouterMark = (c = '#8dffb6', c2 = '#ffb547') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <circle cx="256" cy="256" r="196" fill="none" stroke="${c}" stroke-width="16"/><circle cx="256" cy="256" r="118" fill="none" stroke="${c}" stroke-width="8" opacity=".55"/>
  <path d="M256 256 L256 60 A196 196 0 0 1 425 158 Z" fill="${c}" opacity=".28"/>
  <path d="M256 20v84M256 408v84M20 256h84M408 256h84" stroke="${c}" stroke-width="16" stroke-linecap="round"/>
  <circle cx="334" cy="190" r="26" fill="${c2}"/><circle cx="256" cy="256" r="12" fill="${c}"/></svg>`;

/** Places on the Darb City live map: [name, x, y] on the 1024 x 640 design. Keep in sync with CITY_PINS in the building. */
const CITY_PLACES = [['Nahariya', 318, 122], ['Akko', 306, 226], ['Haifa', 276, 338], ['Tamra', 402, 292], ['Karmiel', 474, 236], ['Safed', 700, 172], ['Tiberias', 742, 338], ['Nazareth', 524, 432], ['Afula', 566, 520], ['Umm al-Fahm', 432, 566]];

const DESIGNS = {
  'city-map': (p, files) => {
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const dots = Array.from({ length: 420 }, () => { const x = 250 + rnd() * 720, y = 40 + rnd() * 580; const sea = x < 330 - (y - 100) * 0.16 + (y > 280 && y < 350 ? -50 : 0); const lake = ((x - 800) / 46) ** 2 + ((y - 300) / 82) ** 2 < 1; return sea || lake ? '' : `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${(1 + rnd() * 1.6).toFixed(1)}" fill="#d9a54c" opacity="${(0.25 + rnd() * 0.5).toFixed(2)}"/>`; }).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 640"><defs>
      <radialGradient id="bg" cx=".55" cy=".45" r=".9"><stop offset="0" stop-color="#0e3527"/><stop offset="1" stop-color="#03110c"/></radialGradient>
      <pattern id="gr" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#1d5a43" stroke-width="1" opacity=".5"/></pattern></defs>
      <rect width="1024" height="640" fill="url(#bg)"/><rect width="1024" height="640" fill="url(#gr)"/>
      <path d="M0 0 L336 0 C330 90 318 150 312 200 C306 240 322 262 334 292 C300 300 262 312 250 336 C262 352 252 420 232 500 C222 560 210 600 204 640 L0 640 Z" fill="#051811" stroke="#d9a54c" stroke-width="2.5"/>
      <ellipse cx="800" cy="300" rx="46" ry="82" fill="#051811" stroke="#d9a54c" stroke-width="2"/>
      ${dots}
      ${CITY_PLACES.map(([n, x, y]) => `<circle cx="${x}" cy="${y}" r="7" fill="#fbe7bd"/><circle cx="${x}" cy="${y}" r="15" fill="none" stroke="#d9a54c" stroke-width="2" opacity=".7"/><text x="${x + 22}" y="${y + 7}" fill="#fbf7ec" font-size="21" font-family="Avenir Next">${n}</text>`).join('')}
      <image href="${url(files.logo)}" x="30" y="26" width="64" height="64"/>
      <text x="106" y="58" fill="#fbf7ec" font-size="34" font-family="Iowan Old Style, Georgia, serif">Darb City</text>
      <text x="106" y="86" fill="#d9a54c" font-size="17" letter-spacing="3" font-family="Avenir Next">LIVE MAP</text>
      <text x="30" y="590" fill="#fbe7bd" font-size="40" font-family="DIN Condensed, Arial Narrow">13,000+</text><text x="30" y="614" fill="#8fa399" font-size="15" letter-spacing="2" font-family="Avenir Next">REAL BUSINESSES</text>
      <text x="30" y="500" fill="#fbe7bd" font-size="40" font-family="DIN Condensed, Arial Narrow">1,138</text><text x="30" y="524" fill="#8fa399" font-size="15" letter-spacing="2" font-family="Avenir Next">PLACES</text></svg>`;
  },
  'city-identity': (p, files) => `<div style="width:100%;height:100%;display:flex;align-items:center;gap:50px;padding:0 70px;background:radial-gradient(ellipse at 30% 50%,#12412f 0%,#03110c 75%);border:5px solid #6d4c17;outline:1.5px solid #d9a54c;outline-offset:-16px">
      <img src="${url(files.logo)}" style="width:330px;height:330px;object-fit:contain;filter:drop-shadow(0 0 40px rgba(217,165,76,.35))">
      <div><div class="s" style="font-size:150px;line-height:.95;color:#fbf7ec">Darb</div>
        <div style="font-size:52px;color:#d9a54c;margin-top:6px;letter-spacing:.04em">درب · דרב</div>
        <div style="width:120px;height:3px;background:#d9a54c;margin:26px 0 22px"></div>
        <div style="font-size:30px;line-height:1.25;color:#fbe7bd;max-width:470px">Every business, in every city, town and village, one search away.</div></div></div>`,
  'scouter-mark': () => scouterMark(),
  kinton: (p) => {
    const orbs = [['iPhone', 150, 420], ['Mac', 330, 250], ['Windows', 560, 330], ['Android', 760, 200], ['Linux', 880, 440]];
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 640"><defs>
      <radialGradient id="o" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#eaffff"/><stop offset=".4" stop-color="${hex(p.accent)}"/><stop offset="1" stop-color="#06323c"/></radialGradient>
      <radialGradient id="bg" cx=".5" cy=".2" r="1"><stop offset="0" stop-color="#0b2f33"/><stop offset="1" stop-color="#020a0c"/></radialGradient></defs>
      <rect width="1024" height="640" fill="url(#bg)"/>
      <path d="M150 420 Q 360 60 760 200" fill="none" stroke="#d9a54c" stroke-width="3" stroke-dasharray="2 12" stroke-linecap="round"/>
      <path d="M330 250 Q 600 120 880 440" fill="none" stroke="${hex(p.accent)}" stroke-width="2" opacity=".5" stroke-dasharray="2 12" stroke-linecap="round"/>
      <rect x="430" y="150" width="34" height="42" rx="5" fill="#fbf7ec" transform="rotate(-18 447 171)"/><circle cx="447" cy="171" r="60" fill="#d9a54c" opacity=".12"/>
      ${orbs.map(([n, x, y]) => `<circle cx="${x}" cy="${y}" r="62" fill="${hex(p.accent)}" opacity=".1"/><circle cx="${x}" cy="${y}" r="38" fill="url(#o)"/><text x="${x}" y="${y + 74}" fill="#fbf7ec" font-size="22" text-anchor="middle" font-family="Avenir Next">${n}</text>`).join('')}
      <text x="48" y="70" fill="#fbf7ec" font-size="40" font-family="Iowan Old Style, Georgia, serif">Your devices float as orbs.</text>
      <text x="48" y="106" fill="#d9a54c" font-size="22" font-family="Avenir Next">Drag a file onto one and it shoots across in an arc · end-to-end encrypted</text>
      <text x="976" y="616" fill="#8fa399" font-size="16" text-anchor="end" font-family="Avenir Next">concept view, drawn from the README</text></svg>`;
  },
  ki: (p) => {
    const arcs = [[250, 210, 395, 300, '#ff7a3d'], [180, 380, 395, 300, '#7fe0b4'], [560, 180, 395, 300, '#ff7a3d'], [600, 420, 395, 300, '#fbe7bd'], [330, 110, 395, 300, '#7fe0b4'], [470, 520, 395, 300, '#ff7a3d']];
    const lat = [-150, -100, -50, 0, 50, 100, 150].map((d) => `<ellipse cx="395" cy="${320 + d}" rx="${Math.sqrt(Math.max(0, 215 * 215 - d * d)).toFixed(0)}" ry="${(Math.sqrt(Math.max(0, 215 * 215 - d * d)) * 0.16).toFixed(0)}" fill="none" stroke="#3f8a6c" stroke-width="1" opacity=".6"/>`).join('');
    const lon = [30, 80, 130, 180, 215].map((rx) => `<ellipse cx="395" cy="320" rx="${rx}" ry="215" fill="none" stroke="#3f8a6c" stroke-width="1" opacity=".6"/>`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 640"><defs><radialGradient id="g" cx=".38" cy=".32" r=".8"><stop offset="0" stop-color="#17543f"/><stop offset="1" stop-color="#03110c"/></radialGradient></defs>
      <rect width="1024" height="640" fill="#041510"/><circle cx="395" cy="320" r="215" fill="url(#g)" stroke="#d9a54c" stroke-width="2"/>${lat}${lon}
      ${arcs.map(([x1, y1, x2, y2, c]) => `<path d="M${x1} ${y1} Q ${(x1 + x2) / 2} ${Math.min(y1, y2) - 120} ${x2} ${y2}" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round"/><circle cx="${x1}" cy="${y1}" r="6" fill="${c}"/>`).join('')}
      <circle cx="395" cy="300" r="10" fill="#fbf7ec"/><circle cx="395" cy="300" r="26" fill="none" stroke="#fbf7ec" stroke-width="2" opacity=".6"/>
      <text x="660" y="150" fill="#fbf7ec" font-size="44" font-family="Iowan Old Style, Georgia, serif">The Watchtower</text>
      <text x="660" y="188" fill="#d9a54c" font-size="21" font-family="Avenir Next">Attacks arc in from around the world</text>
      ${[['Bots', '#ff7a3d'], ['Crypto-miners', '#fbe7bd'], ['Humans typing by hand', '#7fe0b4']].map(([t, c], i) => `<circle cx="672" cy="${262 + i * 52}" r="10" fill="${c}"/><text x="700" y="${270 + i * 52}" fill="#fbf7ec" font-size="26" font-family="Avenir Next">${t}</text>`).join('')}
      <text x="660" y="470" fill="#8fa399" font-size="19" font-family="Avenir Next">Sensors can only answer. Attacker IPs</text><text x="660" y="496" fill="#8fa399" font-size="19" font-family="Avenir Next">never appear in public views.</text>
      <text x="976" y="616" fill="#8fa399" font-size="16" text-anchor="end" font-family="Avenir Next">concept view, drawn from the README</text></svg>`;
  },
  capsule: (p) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 640"><rect width="1024" height="640" fill="#03110c"/>
      <rect x="120" y="60" width="290" height="520" rx="44" fill="#0b2219" stroke="#6d4c17" stroke-width="3"/>
      <rect x="150" y="150" width="230" height="230" rx="34" fill="#0e3527" stroke="#d9a54c" stroke-width="1.5"/>
      <circle cx="265" cy="265" r="78" fill="none" stroke="#123d2d" stroke-width="16"/><path d="M265 187 A78 78 0 1 1 198 304" fill="none" stroke="${hex(p.accent)}" stroke-width="16" stroke-linecap="round"/>
      <circle cx="265" cy="265" r="50" fill="none" stroke="#123d2d" stroke-width="12"/><path d="M265 215 A50 50 0 0 1 312 282" fill="none" stroke="${hex(p.accent2)}" stroke-width="12" stroke-linecap="round"/>
      <circle cx="265" cy="265" r="16" fill="#d9a54c"/>
      <text x="265" y="430" fill="#fbf7ec" font-size="54" text-anchor="middle" font-family="Avenir Next" font-weight="600">16:00</text>
      <text x="265" y="468" fill="#8fa399" font-size="18" text-anchor="middle" font-family="Avenir Next">tired: slouching since lunch</text>
      <text x="480" y="170" fill="#fbf7ec" font-size="46" font-family="Iowan Old Style, Georgia, serif">Your character,</text><text x="480" y="226" fill="#fbf7ec" font-size="46" font-family="Iowan Old Style, Georgia, serif">in your pocket.</text>
      ${[['Health', p.accent], ['Stamina', p.accent2]].map(([t, c], i) => `<circle cx="492" cy="${300 + i * 50}" r="10" fill="${hex(c)}"/><text x="518" y="${308 + i * 50}" fill="#fbf7ec" font-size="26" font-family="Avenir Next">${t} follows your real day</text>`).join('')}
      <text x="480" y="440" fill="#8fa399" font-size="20" font-family="Avenir Next">Home-screen widget · offline habit check-ins</text>
      <text x="976" y="616" fill="#8fa399" font-size="16" text-anchor="end" font-family="Avenir Next">concept view, drawn from the README</text></svg>`,
  genki: () => {
    const n = [['ingest', 150, 330], ['Kafka', 340, 200], ['RabbitMQ', 340, 460], ['quests', 560, 150], ['recall', 590, 330], ['battle log', 560, 500], ['push', 820, 330]];
    const e = [[0, 1], [0, 2], [1, 3], [1, 4], [2, 5], [2, 4], [3, 6], [4, 6], [5, 6]];
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 640"><rect width="1024" height="640" fill="#03110c"/>
      ${e.map(([a, b], i) => `<path d="M${n[a][1]} ${n[a][2]} L${n[b][1]} ${n[b][2]}" stroke="${i === 5 ? '#ffb547' : '#fbe7bd'}" stroke-width="${i === 5 ? 5 : 2.5}" opacity="${i === 5 ? 1 : 0.55}"/><circle cx="${(n[a][1] * 0.4 + n[b][1] * 0.6).toFixed(0)}" cy="${(n[a][2] * 0.4 + n[b][2] * 0.6).toFixed(0)}" r="6" fill="#fff8e6"/>`).join('')}
      ${n.map(([t, x, y]) => `<circle cx="${x}" cy="${y}" r="34" fill="#d9a54c" opacity=".14"/><rect x="${x - 22}" y="${y - 22}" width="44" height="44" rx="8" fill="#0e3527" stroke="#d9a54c" stroke-width="2"/><text x="${x}" y="${y + 52}" fill="#fbf7ec" font-size="20" text-anchor="middle" font-family="Avenir Next">${t}</text>`).join('')}
      <text x="48" y="66" fill="#fbf7ec" font-size="40" font-family="Iowan Old Style, Georgia, serif">The Mesh Map</text>
      <text x="48" y="100" fill="#d9a54c" font-size="21" font-family="Avenir Next">Each request is a point of light on the roads between services. A slow road turns amber.</text>
      <text x="976" y="616" fill="#8fa399" font-size="16" text-anchor="end" font-family="Avenir Next">concept view, drawn from the README</text></svg>`;
  },
  scouter: (p) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 640"><rect width="1024" height="640" fill="#0d1226"/>
      <g transform="translate(90 120) scale(.78)">${scouterMark().replace(/<\/?svg[^>]*>/g, '')}</g>
      <text x="540" y="150" fill="#b9c0dd" font-size="24" font-family="Avenir Next">Match score</text>
      <text x="540" y="250" fill="${hex(p.accent)}" font-size="112" font-family="DIN Condensed, Arial Narrow">8,258</text><text x="800" y="250" fill="#b9c0dd" font-size="34" font-family="DIN Condensed, Arial Narrow">/ 10,000</text>
      ${['Every point is tied to a sentence quoted from the post', 'If a requirement cannot be quoted, it does not score', 'Three years of experience asked? The score drops'].map((t, i) => `<path d="M540 ${310 + i * 56}h12" stroke="${hex(p.accent2)}" stroke-width="4"/><text x="566" y="${318 + i * 56}" fill="#fbf3e2" font-size="17.5" font-family="Avenir Next">${t}</text>`).join('')}
      <text x="976" y="616" fill="#b9c0dd" font-size="16" text-anchor="end" font-family="Avenir Next">drawn from the README</text></svg>`,
};

// ---------------------------------------------------------------- page templates

const nameBlock = (p, src, h) => src.wordmark
  ? `<img src="${url(src.wordmark)}" style="height:${h}px;max-width:100%;object-fit:contain;object-position:left">`
  : `<div class="s" style="font-size:${Math.round(h * 0.62)}px;line-height:1;color:#fbf7ec;white-space:nowrap">${esc(p.name)}</div>`;

const markImg = (src, size, files) => `<img src="${url(files.logo)}" style="width:${size}px;height:${size}px;object-fit:contain">`;

function templates(p, src, files) {
  const a = hex(p.accent), a2 = hex(p.accent2);
  const chip = p.statusLine ? `<span class="d" style="font-size:19px;letter-spacing:.2em;padding:5px 12px 2px;border:1.5px solid ${a};color:${a}">${STATUS[p.status]}</span>` : `<span class="d" style="font-size:19px;letter-spacing:.2em;padding:5px 12px 2px;background:${a};color:#06100c">${STATUS[p.status]}</span>`;
  const shot = files.screens[src.billboardShot ?? 0];
  return {
    sign: [1024, 256, `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;gap:34px;padding:0 44px;border-top:6px solid ${a};border-bottom:6px solid ${a};background:#040806">
        ${src.wordmark ? '' : markImg(src, 150, files)}
        ${src.wordmark ? `<img src="${url(src.wordmark)}" style="height:${src.wordmarkOnBlack ? 196 : 176}px;max-width:930px;object-fit:contain">` : `<div class="s" style="font-size:118px;line-height:1;white-space:nowrap">${esc(p.name)}</div>`}</div>`],
    plaque: [768, 384, `<div style="width:100%;height:100%;padding:26px 34px;background:linear-gradient(160deg,#0e3527,#03110c);border:3px solid #6d4c17;outline:1px solid #d9a54c;outline-offset:-9px;display:flex;flex-direction:column">
        <div style="display:flex;align-items:center;gap:16px">${markImg(src, 54, files)}<div class="s" style="font-size:40px;line-height:1">${esc(p.name)}</div><div style="flex:1"></div>${chip}</div>
        <div style="font-size:21px;line-height:1.36;color:#e9e2c8;margin-top:16px;flex:1">${esc(p.what)}</div>
        <div style="font-size:19px;color:#fbe7bd"><span class="d" style="letter-spacing:.22em;color:#d9a54c;font-size:17px">My role&nbsp;&nbsp;</span>${esc(p.role)}</div>
        ${p.statusLine ? `<div style="font-size:17px;color:${a};margin-top:7px;font-style:italic">${esc(p.statusLine)}</div>` : ''}</div>`],
    billboard: [1024, 512, `<div style="width:100%;height:100%;display:flex;background:#03110c">
        <div style="width:43%;padding:38px 30px 30px 40px;display:flex;flex-direction:column;border-left:12px solid ${a}">
          <div style="display:flex;align-items:center;gap:14px">${src.wordmark ? '' : markImg(src, 76, files)}${chip}</div>
          <div style="margin-top:22px">${nameBlock(p, src, src.wordmarkOnBlack ? 64 : 92)}</div>
          <div style="font-size:${p.tagline.length > 60 ? 25 : 31}px;line-height:1.22;color:#fbe7bd;margin-top:20px;flex:1">${esc(p.tagline)}</div>
          <div class="d" style="font-size:20px;letter-spacing:.3em;color:${a}">${esc(p.building)}</div></div>
        <div style="flex:1;background:#03110c url('${url(src.billboardArt ? files.art : shot)}') ${src.billboardArt ? 'center/contain' : (src.billboardPos ?? 'left top') + '/cover'} no-repeat;border-bottom:8px solid ${a2}"></div></div>`],
    poster: [512, 768, `<div style="width:100%;height:100%;display:flex;flex-direction:column;background:#03110c;border:6px solid ${a}">
        <div style="height:56%;background:#000 url('${url(files.art ?? shot)}') ${src.art ? (src.artPos ?? '82% center') : 'left top'}/cover no-repeat"></div>
        <div style="padding:26px 30px;flex:1;display:flex;flex-direction:column">
          <div style="display:flex;align-items:center;gap:14px">${markImg(src, 64, files)}<div class="s" style="font-size:44px;line-height:1">${esc(p.name)}</div></div>
          <div style="font-size:${p.tagline.length > 60 ? 21 : 26}px;line-height:1.25;color:#fbe7bd;margin-top:18px;flex:1">${esc(p.tagline)}</div>
          <div class="d" style="font-size:17px;letter-spacing:.3em;color:${a}">${STATUS[p.status]} · Darb Island</div></div></div>`],
    banner: [256, 640, `<div style="width:100%;height:100%;display:flex;flex-direction:column;align-items:center;background:linear-gradient(180deg,${a} 0,${a} 10px,#0e3527 10px,#03110c 100%);border-bottom:10px solid ${a}">
        <div style="margin-top:44px">${markImg(src, 150, files)}</div>
        <div class="d" style="writing-mode:vertical-rl;font-size:66px;letter-spacing:.14em;color:#fbf7ec;margin-top:26px;flex:1;white-space:nowrap">${esc(p.short ?? p.name)}</div></div>`],
  };
}

const screenHtml = (s, p, files) => {
  if (typeof s === 'string') return `<div style="width:100%;height:100%;background:#03110c url('${url(s)}') center top/cover no-repeat"></div>`;
  if (s.phone) return `<div style="width:100%;height:100%;display:flex;align-items:center;gap:56px;padding:0 90px;background:linear-gradient(120deg,${hex(p.accent)} 0 38%,#1c1714 38%)">
      <img src="${url(s.phone)}" style="height:590px;border-radius:26px;border:6px solid #1c1714;box-shadow:0 18px 50px rgba(0,0,0,.5)">
      <div><div class="s" style="font-size:54px;line-height:1.08;color:#fff">${esc(p.name)}</div><div style="font-size:27px;line-height:1.3;color:#fff4cc;margin-top:18px;max-width:420px">${esc(s.caption)}</div></div></div>`;
  return DESIGNS[s.design](p, files);
};

// ---------------------------------------------------------------- build

const only = process.argv.slice(2);
const all = PROJECTS.flatMap((p) => [p, ...(p.rooms ?? []).map((r) => ({ ...r, short: r.name.replace('Darb ', ''), building: `A room inside ${p.name}` }))]);
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'darb-art-'));
let n = 0;
async function render(html, w, h, out, transparent = false) {
  const isSvg = html.trimStart().startsWith('<svg');
  const doc = `<!doctype html><html><head><meta charset="utf-8"><style>${BASE}${transparent ? 'html,body{background:transparent}' : ''}${isSvg ? 'svg{width:100%;height:100%;display:block}' : ''}</style></head><body>${html}</body></html>`;
  const f = path.join(tmpDir, `p${n++}.html`);
  writeFileSync(f, doc);
  await page.setViewportSize({ width: w, height: h });
  await page.goto(pathToFileURL(f).href, { waitUntil: 'load' });
  await page.evaluate(() => Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; })))));
  const broken = await page.evaluate(() => [...document.images].filter((i) => !i.naturalWidth).map((i) => i.src));
  if (broken.length) throw new Error(`missing image(s) for ${out}: ${broken.join(', ')}`);
  await page.waitForTimeout(60);
  await page.screenshot(out.endsWith('.png') ? { path: out, omitBackground: transparent } : { path: out, type: 'jpeg', quality: 86 });
}

for (const p of all) {
  if (only.length && !only.includes(p.id)) continue;
  const src = SOURCES[p.id];
  if (!src) throw new Error(`no sources for ${p.id}`);
  const dir = path.join('public/projects', p.id);
  mkdirSync(dir, { recursive: true });
  const files = { logo: path.resolve(dir, 'logo.png'), screens: p.images.screens.map((s) => path.resolve('public', s)), art: src.art ? path.resolve(dir, 'art.jpg') : null };
  for (const f of [src.mark, src.wordmark, src.art, ...src.screens.map((s) => (typeof s === 'string' ? s : s.phone))]) if (typeof f === 'string' && !existsSync(f)) throw new Error(`source missing: ${f}`);
  // logo
  await render(typeof src.mark === 'string' ? `<div style="width:100%;height:100%;background:url('${url(src.mark)}') center/contain no-repeat"></div>` : DESIGNS[src.mark.design](p), 512, 512, files.logo, true);
  // screens + art
  if (src.screens.length !== p.images.screens.length) throw new Error(`${p.id}: config lists ${p.images.screens.length} screens, sources have ${src.screens.length}`);
  for (let i = 0; i < src.screens.length; i++) await render(screenHtml(src.screens[i], p, files), 1024, 640, files.screens[i]);
  if (src.art) await render(typeof src.art === 'string' ? `<div style="width:100%;height:100%;background:#03110c url('${url(src.art)}') center/contain no-repeat"></div>` : DESIGNS[src.art.design](p, files), 1024, 640, files.art);
  // composed pieces
  for (const [name, [w, h, html]] of Object.entries(templates(p, src, files))) await render(html, w, h, path.resolve('public', p.images[name]));
  console.log(`${p.id}: logo, ${src.screens.length} screens${src.art ? ', art' : ''}, sign, plaque, billboard, poster, banner`);
}
await browser.close();
