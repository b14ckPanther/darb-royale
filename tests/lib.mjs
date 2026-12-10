// Shared Playwright helpers for the automated checks.
import { chromium } from 'playwright';

export const URL = process.env.DARB_URL || 'http://127.0.0.1:5188';

/** Launch Chromium with the real GPU where available (falls back to software GL). */
export async function launch({ headed = false, width = 1440, height = 900, fullBrowser = false, dpr = 1 } = {}) {
  const args = [
    '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ];
  // fullBrowser = the real Chromium in new-headless mode (needed for pointer lock); default is the lighter headless shell
  const browser = await chromium.launch({ headless: !headed, args, ...(fullBrowser ? { channel: 'chromium' } : {}) });
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
  // Keep Vite's hot-reload socket silent: source files may be edited while a test runs, and a reload mid-test would abort it.
  await context.routeWebSocket(/.*/, () => {});
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return { browser, context, page, errors };
}

export async function openGame(page, query = '') {
  await page.goto(`${URL}/${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__DARB__ && window.__DARB__.ready === true, null, { timeout: 90000 });
}
