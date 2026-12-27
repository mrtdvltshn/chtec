import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { launch } from './pw.mjs';
import { serve } from './qa-lib.mjs';
const require = createRequire(import.meta.url);
const jsQR = require('jsqr');
const root = path.resolve('..');
const shots = path.join(root, 'tmp/shots');
const books = path.join(root, 'tmp/books');
const server = await serve(path.join(root, 'dist'), 4173);
const errors = [];
const log = (...a) => console.log(...a);
const watch = (page, tag) => {
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(tag + ' ' + m.type() + ': ' + m.text()); });
  page.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + e.message));
};
const A = await launch();
const a = await A.ctx.newPage();
watch(a, 'A');
await a.setViewportSize({ width: 820, height: 1180 });
let B;
try {
  // ---------- устройство A: импорт файлов
  await a.goto('http://127.0.0.1:4173/', { waitUntil: 'load' });
  await a.waitForSelector('.empty');
  await a.setInputFiles('#file-input', ['proba.txt', 'mumu.fb2', 'mumu.fb2.zip', 'test.epub', 'fake.pdf'].map((f) => path.join(books, f)));
  await a.waitForSelector('.books li:nth-child(4)', { timeout: 15000 });
  await a.waitForFunction(() => !document.querySelector('.notice[role="status"]'));
  log('books:', await a.$$eval('.books li .book-open', (els) => els.map((e) => e.innerText.replace(/\n+/g, ' / '))));
  log('error notice:', await a.textContent('.notice.error span'));
  await a.screenshot({ path: path.join(shots, '20-ipad-library.png') });
  const info = await a.evaluate(async () => {
    const db = await new Promise((res) => { const r = indexedDB.open('chtec'); r.onsuccess = () => res(r.result); });
    const all = (s) => new Promise((res) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => res(r.result); });
    const metas = await all('books'); const contents = await all('content');
    return metas.map((m) => { const c = contents.find((x) => x.paras && x.paras.length && m.words && x.chapters.length === m.chapterCount && x.paras.join(' ').length > 0 && true); return { t: m.title, a: m.author, f: m.format, w: m.words, ch: m.chapterCount, id: m.id }; }).concat([{ contents: contents.map((c) => ({ kinds: c.kinds, ch: c.chapters, first: c.paras.slice(0, 3), last: c.paras.slice(-2) })) }]);
  });
  log(JSON.stringify(info.slice(0, -1)));
  // открыть Му-му, прочитать немного
  await a.click('.books .book-open:has-text("Му-му (отрывок)")');
  await a.waitForSelector('#reader:not([hidden])');
  await a.waitForTimeout(300);
  await a.screenshot({ path: path.join(shots, '21-ipad-reader.png') });
  await a.keyboard.press('Space');
  await a.waitForSelector('#reader.playing');
  await a.waitForTimeout(6000);
  await a.keyboard.press('Space');
  await a.waitForSelector('#reader:not(.playing)');
  await a.waitForTimeout(400);
  const posA = Number(await a.inputValue('.scrub'));
  log('A pos', posA, 'word', await a.evaluate(() => document.querySelector('#reader .rsvp-anchor').textContent));
  await a.click('[data-act="qr"]');
  await a.waitForSelector('.sheet-wrap.open .qr-box svg');
  await a.waitForTimeout(400);
  const code = (await a.textContent('.code')).trim();
  log('code', code);
  const png = await a.locator('.qr-box').screenshot({ type: 'png' });
  fs.writeFileSync(path.join(shots, 'qr.png'), png);
  // кадр для «камеры» устройства B
  const jpg = await a.locator('.qr-box').screenshot({ type: 'jpeg', quality: 90 });
  fs.writeFileSync(path.join(root, 'tmp/qr.mjpeg'), jpg);
  // проверка: код читается сторонним декодером с картинки
  const dec = await a.evaluate(async (b64) => {
    const img = new Image(); await new Promise((r) => { img.onload = r; img.src = 'data:image/png;base64,' + b64; });
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height); return { w: c.width, h: c.height, data: Array.from(d.data) };
  }, png.toString('base64'));
  const res = jsQR(Uint8ClampedArray.from(dec.data), dec.w, dec.h);
  log('QR decoded from screenshot:', res && res.data);
  await a.click('.sheet-head [data-close]');
  await a.waitForTimeout(300);

  // ---------- устройство B: телефон с «камерой»
  B = await launch(['--use-file-for-fake-video-capture=' + path.join(root, 'tmp/qr.mjpeg')]);
  const b = await B.ctx.newPage();
  watch(b, 'B');
  await b.setViewportSize({ width: 390, height: 844 });
  await b.goto('http://127.0.0.1:4173/', { waitUntil: 'load' });
  await b.waitForSelector('.empty');
  // 1) сканируем до того, как книга добавлена
  await b.click('[data-tool="scan"]');
  await b.waitForSelector('text=Этой книги здесь пока нет', { timeout: 10000 }).then(() => log('B: camera scan read code, book missing -> pending')).catch(() => log('B: camera scan did NOT trigger'));
  await b.screenshot({ path: path.join(shots, '23-missing.png') });
  const missing = await b.$('[data-no]');
  if (missing) { await missing.click(); } else {
    // запасной путь: ручной ввод
    await b.fill('#scan-code', code); await b.click('[data-go]');
    await b.waitForSelector('text=Этой книги здесь пока нет'); await b.click('[data-no]');
  }
  await b.waitForTimeout(300);
  // 2) добавляем тот же файл — место применяется
  await b.setInputFiles('#file-input', path.join(books, 'mumu.fb2'));
  await b.waitForSelector('.now');
  await b.waitForTimeout(300);
  await b.screenshot({ path: path.join(shots, '24-pending-applied.png') });
  log('B card:', (await b.innerText('.now')).replace(/\n+/g, ' / '));
  await b.click('.now [data-open]');
  await b.waitForSelector('#reader:not([hidden])');
  log('B pos after pending', await b.inputValue('.scrub'), '(A was', posA + ')');
  // 3) A читает дальше, B сканирует снова — уже с книгой
  await b.click('[data-act="back"]');
  await b.waitForSelector('#library:not([hidden])');
  await b.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error('denied')); });
  await b.click('[data-tool="scan"]');
  await b.waitForSelector('.sheet-wrap.open .cam');
  await b.waitForFunction(() => /Нет доступа/.test(document.querySelector('[data-cam-msg]').textContent));
  await b.screenshot({ path: path.join(shots, '22b-scan-denied.png') });
  await b.fill('#scan-code', 'мусор');
  await b.click('[data-go]');
  log('B bad code error:', await b.textContent('[data-err]'));
  await b.fill('#scan-code', code.replace(/:\d+$/, ':12'));
  await b.click('[data-go]');
  await b.waitForSelector('#reader:not([hidden])');
  await b.waitForTimeout(400);
  log('B pos after manual code', await b.inputValue('.scrub'), 'toast:', await b.textContent('#toast'));
  await b.screenshot({ path: path.join(shots, '25-applied-toast.png') });
  await b.click('.toast-act');
  await b.waitForTimeout(600);
  log('B pos after undo', await b.inputValue('.scrub'));
  // 4) перезагрузка: всё на месте, офлайн тоже
  await b.waitForFunction(() => navigator.serviceWorker.controller || navigator.serviceWorker.ready.then(() => true));
  await b.waitForTimeout(800);
  await B.ctx.setOffline(true);
  await b.reload({ waitUntil: 'load' });
  await b.waitForSelector('.now', { timeout: 8000 });
  log('B offline reload ok:', (await b.innerText('.now h2')), '| sw controller:', await b.evaluate(() => !!navigator.serviceWorker.controller));
  await b.click('[data-tool="stats"]');
  await b.waitForSelector('.sheet-wrap.open');
  await b.waitForTimeout(350);
  await b.screenshot({ path: path.join(shots, '26-stats-empty.png') });
  await B.ctx.setOffline(false);
  // статистика на A
  await a.click('[data-act="back"]');
  await a.waitForSelector('#library:not([hidden])');
  await a.click('[data-tool="stats"]');
  await a.waitForSelector('.sheet-wrap.open .stat-grid');
  await a.waitForTimeout(350);
  await a.screenshot({ path: path.join(shots, '27-ipad-stats.png') });
  log('A stats:', (await a.innerText('.sheet-body')).replace(/\n+/g, ' / '));
} catch (e) { console.log('FAIL', e.message.split('\n').slice(0, 6).join('\n')); await a.screenshot({ path: path.join(shots, '98-failA.png') }); if (B) { let i = 0; for (const p of B.ctx.pages()) await p.screenshot({ path: path.join(shots, `99-failB${i++}.png`) }).catch(() => {}); } }
console.log('errors:', errors);
await A.cleanup(); if (B) await B.cleanup(); server.close();
