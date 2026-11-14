// Contact sheet of local images for visual review: node scripts/contact-sheet.mjs out.png [cols] < list-of-paths
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const out = process.argv[2]; const cols = Number(process.argv[3] || 4); const cell = Number(process.argv[4] || 380);
const files = readFileSync(0, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
const html = `<body style="margin:0;background:#222;font:11px monospace;color:#fff"><div style="display:grid;grid-template-columns:repeat(${cols},${cell}px);gap:6px;padding:6px">` +
  files.map((f, i) => `<div><div style="height:${Math.round(cell * 0.66)}px;background:#444 url('${pathToFileURL(path.resolve(f)).href}') center/contain no-repeat"></div><div style="padding:2px 0;word-break:break-all">${i + 1}. ${f.split('/').slice(-3).join('/')}</div></div>`).join('') + '</div></body>';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: cols * (cell + 6) + 6, height: 600 } });
const tmp = path.join(mkdtempSync(path.join(os.tmpdir(), 'sheet-')), 'index.html'); writeFileSync(tmp, html);
await p.goto(pathToFileURL(tmp).href, { waitUntil: 'load' }); await p.waitForTimeout(500);
await p.screenshot({ path: out, fullPage: true }); await b.close(); console.log('wrote', out, files.length, 'images');
