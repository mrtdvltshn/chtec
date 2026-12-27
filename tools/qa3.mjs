import path from 'node:path';
import fs from 'node:fs';
import { launch } from './pw.mjs';
import { serve } from './qa-lib.mjs';
const root = path.resolve('..');
const shots = path.join(root, 'tmp/shots');
const server = await serve(path.join(root, 'dist'), 4173);
const server2 = await serve(path.join(root, 'dist-preview'), 4174);
// страница-обёртка: предпросмотр в iframe без same-origin, как на хостинге
fs.writeFileSync(path.join(root, 'tmp/frame.html'), '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%}</style><iframe sandbox="allow-scripts allow-forms allow-popups allow-modals" src="http://127.0.0.1:4174/"></iframe>');
const server3 = await serve(path.join(root, 'tmp'), 4175);
const errors = [];
const log = (...a) => console.log(...a);
const A = await launch();
const page = await A.ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
const shot = (n) => page.screenshot({ path: path.join(shots, n + '.png') });
const bounds = () => page.evaluate(() => {
  const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]; };
  return { vw: innerWidth, vh: innerHeight, sx: document.documentElement.scrollWidth, rsvp: r('#reader .rsvp'), bottom: r('.rd-bottom'), note: r('.rd-note'), top: r('.rd-top'), tune: r('.tune') };
});
try {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('http://127.0.0.1:4173/', { waitUntil: 'load' });
  await page.click('[data-tool="sample"]');
  await page.waitForSelector('#reader:not([hidden]) .rsvp-c');
  await page.waitForTimeout(300);
  await shot('30-se-reader');
  log('375x667', JSON.stringify(await bounds()));
  // скорость: 20 секунд чтения без отсчёта
  await page.click('.rd-stage');
  await page.waitForSelector('#reader.playing');
  const t0 = Date.now();
  await page.waitForTimeout(1500);
  await page.click('.rd-stage');
  await page.waitForSelector('#reader:not(.playing)');
  const pos = Number(await page.inputValue('.scrub'));
  log('20s reading -> word', pos, 'effective wpm', Math.round(pos / ((Date.now() - t0) / 60000)));
  // длинное слово: ищем самое длинное и прыгаем
  const long = await page.evaluate(() => {
    const spans = null; return null;
  });
  // шрифт крупнее -> длинные слова должны ужиматься
  for (let i = 0; i < 12; i++) await page.click('[data-act="bigger"]');
  await page.click('[data-act="context"]');
  await page.waitForSelector('.ctx span');
  const target = await page.$$eval('.ctx span', (els) => { let best = els[0]; for (const e of els) if (e.textContent.length > best.textContent.length) best = e; return { w: best.dataset.w, t: best.textContent }; });
  await page.click(`.ctx span[data-w="${target.w}"]`);
  await page.waitForTimeout(400);
  const fit = await page.evaluate(() => { const l = document.querySelector('#reader .rsvp-l').getBoundingClientRect(), r = document.querySelector('#reader .rsvp-r').getBoundingClientRect(), box = document.querySelector('#reader .rsvp-line').getBoundingClientRect(); return { left: Math.round(l.left - box.left), right: Math.round(box.right - r.right), fs: getComputedStyle(document.querySelector('#reader .rsvp-anchor')).fontSize }; });
  log('long word', target.t, JSON.stringify(fit));
  await shot('31-se-longword');
  // альбомная ориентация телефона
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(300);
  await shot('32-landscape');
  log('844x390', JSON.stringify(await bounds()));
  // компьютер
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  await shot('33-desktop-reader');
  // остановка в конце главы + конец книги
  await page.click('[data-act="settings"]');
  await page.waitForSelector('.sheet-wrap.open .set-group');
  await page.locator('[data-sw="stopAtChapter"]').check({ force: true });
  await page.locator('[data-sw="countdown"]').uncheck({ force: true });
  await page.locator('[data-range="wpm"]').fill('1500');
  await page.click('[data-seg="pauses"] [data-v="off"]');
  await page.click('.sheet-head [data-close]');
  await page.waitForTimeout(300);
  log('wpm label', await page.textContent('[data-wpm]'));
  await page.click('.rd-stage');
  await page.waitForSelector('.rd-note strong', { timeout: 60000 });
  log('note:', await page.innerText('.rd-note'), '| chapter', await page.textContent('.rd-titles .c'));
  await shot('34-chapter-end');
  // прыжок к концу и дочитывание
  await page.evaluate(() => { const s = document.querySelector('.scrub'); s.value = s.max - 12; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.click('.rd-stage');
  await page.waitForFunction(() => /Книга прочитана/.test(document.querySelector('.rd-note').textContent), null, { timeout: 30000 });
  await page.waitForTimeout(300);
  await shot('35-book-end');
  await page.click('.rd-note [data-act="back"]');
  await page.waitForSelector('#library:not([hidden]) .books');
  await page.waitForTimeout(300);
  await shot('36-desktop-library');
  log('library row:', (await page.innerText('.books li')).replace(/\n+/g, ' / '), '| now card present:', !!(await page.$('.now')));
  // действия с книгой, удаление
  await page.click('[data-more]');
  await page.waitForSelector('.sheet-wrap.open [data-a="del"]');
  await page.waitForTimeout(300);
  await shot('37-book-actions');
  await page.click('[data-a="del"]');
  await page.waitForSelector('.sheet-wrap.open [data-yes]');
  await page.waitForTimeout(300);
  await shot('38-confirm');
  await page.click('[data-yes]');
  await page.waitForSelector('.empty');
  log('deleted -> empty state');

  // ---------- сборка предпросмотра в iframe без same-origin
  const p2 = await A.ctx.newPage();
  const e2 = [];
  p2.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') e2.push(m.type() + ': ' + m.text()); });
  p2.on('pageerror', (e) => e2.push('pageerror: ' + e.message));
  await p2.setViewportSize({ width: 390, height: 844 });
  await p2.goto('http://127.0.0.1:4175/frame.html', { waitUntil: 'load' });
  const f = p2.frameLocator('iframe');
  await f.locator('.empty').waitFor();
  await p2.screenshot({ path: path.join(shots, '40-preview-empty.png') });
  await f.locator('[data-tool="sample"]').click();
  await f.locator('#reader:not([hidden]) .rsvp-c').waitFor();
  await f.locator('.rd-stage').click();
  await f.locator('#reader.playing').waitFor({ timeout: 5000 });
  await p2.waitForTimeout(1500);
  await f.locator('.rd-stage').click();
  await f.locator('[data-act="qr"]').click();
  await f.locator('.qr-box svg').waitFor();
  await p2.waitForTimeout(350);
  await p2.screenshot({ path: path.join(shots, '41-preview-qr.png') });
  await f.locator('.sheet-head [data-close]').click();
  await f.locator('[data-act="back"]').click();
  await f.locator('.now').waitFor();
  await p2.waitForTimeout(300);
  await p2.screenshot({ path: path.join(shots, '42-preview-library.png') });
  log('preview errors:', e2);
} catch (e) { console.log('FAIL', e.message.split('\n').slice(0, 6).join('\n')); await shot('99-fail3'); }
console.log('errors:', errors);
await A.cleanup(); server.close(); server2.close(); server3.close();
