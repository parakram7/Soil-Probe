// Render the logo (assets/logo.svg) to PNG app icons. Run once after changing the logo.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }
const svg = await readFile(new URL('../assets/logo.svg', import.meta.url), 'utf8');
const b = await chromium.launch();
const p = await b.newPage();
for (const [name, size, pad] of [['icon-192.png', 192, 0], ['icon-512.png', 512, 0], ['icon-maskable-512.png', 512, 0.12], ['apple-touch-icon.png', 180, 0.04]]) {
  await p.setViewportSize({ width: size, height: size });
  const inset = Math.round(size * pad);
  await p.setContent(`<html><body style="margin:0;background:#faf6ee"><div style="padding:${inset}px;width:${size - 2 * inset}px;height:${size - 2 * inset}px">${svg.replace('<svg ', '<svg width="100%" height="100%" ')}</div></body></html>`);
  await p.screenshot({ path: new URL(`../icons/${name}`, import.meta.url).pathname, omitBackground: false });
}
await b.close();
console.log('icons written');
