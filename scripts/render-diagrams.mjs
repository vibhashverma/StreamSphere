/**
 * Renders docs/diagrams/*.mmd to PNG with Mermaid in Google Chrome.
 * Mermaid is not a project dependency; point MERMAID_JS at its dist/mermaid.min.js:
 *   npm install --prefix <tmp> mermaid && MERMAID_JS=<tmp>/node_modules/mermaid/dist/mermaid.min.js node scripts/render-diagrams.mjs
 */
/* global window, document -- evaluated inside the browser page */
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ROOT } from './lib.mjs';

const { chromium } = createRequire(join(ROOT, 'apps/web/package.json'))('@playwright/test');
const mermaid = process.env.MERMAID_JS;
if (!mermaid) throw new Error('Set MERMAID_JS to mermaid.min.js');
const dir = join(ROOT, 'docs/diagrams');
const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL || 'chrome' });
const page = await browser.newPage({ viewport: { width: 1600, height: 1200 }, deviceScaleFactor: 2 });
await page.setContent('<html><body style="margin:0;background:#fff"><div id="out" style="display:inline-block;padding:16px"></div></body></html>');
await page.addScriptTag({ path: mermaid });
await page.evaluate(() => window.mermaid.initialize({ startOnLoad: false, theme: 'neutral', er: { useMaxWidth: false }, flowchart: { useMaxWidth: false }, sequence: { useMaxWidth: false }, state: { useMaxWidth: false }, maxTextSize: 200000 }));
for (const file of readdirSync(dir).filter((f) => f.endsWith('.mmd'))) {
  const source = readFileSync(join(dir, file), 'utf8');
  await page.evaluate(async ([id, text]) => {
    const { svg } = await window.mermaid.render(id, text);
    const out = document.getElementById('out');
    out.innerHTML = svg;
    const element = out.querySelector('svg');
    const box = element.viewBox.baseVal;
    element.style.maxWidth = 'none';
    element.setAttribute('width', box.width);
    element.setAttribute('height', box.height);
  }, [`d${file.replace(/[^a-z]/gi, '')}`, source]);
  await page.locator('#out').screenshot({ path: join(dir, file.replace('.mmd', '.png')) });
  console.log('rendered', file);
}
await browser.close();
