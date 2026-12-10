// node tests/eval.mjs "<js expression evaluated in page>" [query]
import { launch, openGame } from './lib.mjs';
const { browser, page, errors } = await launch();
await openGame(page, process.argv[3] ?? '?test=1');
await page.addScriptTag({ path: 'tests/look.js' });
const r = await page.evaluate(process.argv[2]);
console.log(JSON.stringify(r, null, 1));
if (errors.length) console.log('ERRORS:', errors.slice(0, 8).join('\n'));
await browser.close();
