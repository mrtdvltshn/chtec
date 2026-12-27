import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch } from './pw.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '../src/icons');
fs.mkdirSync(out, { recursive: true });
const { ctx, cleanup } = await launch();
const page = await ctx.newPage();
const jobs = [['apple-touch-icon.png', 180, 0], ['icon-192.png', 192, 0], ['icon-512.png', 512, 0], ['icon-maskable-512.png', 512, 1], ['favicon-32.png', 64, 0]];
for (const [name, s, m] of jobs) {
  await page.goto(pathToFileURL(path.join(here, 'icon.html')).href + `?s=${s}${m ? '&mask=1' : ''}`);
  await page.waitForSelector('body[data-ready]');
  await page.locator('#icon').screenshot({ path: path.join(out, name), type: 'png' });
}
await cleanup();
console.log('icons ok');
