// Библиотека: «Продолжить чтение», список книг, добавление файлов.
import { $, esc, icon, fmtDuration, fmtNum, fmtWhen, pct, plural, toast, loadScript } from './util.js';
import { listBooks, getBook, putBook, putContent, getSettings, getDeviceId, deviceLabel, isPersistent, kvGet, kvSet } from './store.js';
import { importBytes, ImportError } from './importers.js';
import { takePending } from './sync.js';
import { splitAtAnchor } from './text.js';
import { openBook, isReaderOpen } from './ui-reader.js';
import { showSettings, showScan, showStats, showBookActions } from './ui-sheets.js';

const SAMPLE_NAME = 'chekhov-dama-s-sobachkoy.fb2';
const DEMO = ['Слово', 'за', 'словом,', 'не', 'отводя', 'взгляда', 'от', 'красной', 'буквы.'];

let demoTimer = 0;
let busy = '';
let lastError = '';
let hintDismissed = false;

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const isStandalone = () => navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches;

const finished = (b) => !!b.progress && b.progress.word >= b.words - 1;

function coverHtml(b, small) {
  const letter = esc((b.title || '?').trim().charAt(0).toUpperCase());
  return `<span class="cover${small ? ' sm' : ''}">${b.cover ? `<img src="${esc(b.cover)}" alt="" loading="lazy">` : `<span aria-hidden="true">${letter}</span>`}</span>`;
}

function rsvpHtml(word) {
  const [l, a, r] = splitAtAnchor(word);
  return `<span class="rsvp-anchor"><span class="rsvp-l">${esc(l)}</span><span class="rsvp-c">${esc(a)}</span><span class="rsvp-r">${esc(r)}</span></span>`;
}
export { rsvpHtml };

function nowCard(b) {
  const s = getSettings();
  const p = pct(b.progress.word, b.words);
  const k = 60000 / s.wpm;
  const facts = [];
  if (b.snap) {
    if (b.snap.chUnits > 0) facts.push(`До конца главы — <b>${fmtDuration(b.snap.chUnits * k)}</b>`);
    facts.push(`До конца книги — <b>${fmtDuration(b.snap.bookUnits * k)}</b>`);
  } else {
    facts.push(`До конца книги — <b>${fmtDuration(b.units * (1 - b.progress.word / Math.max(1, b.words)) * k)}</b>`);
  }
  const when = fmtWhen(b.progress.updatedAt);
  if (b.progress.via === 'qr') facts.push(`Позиция перенесена по QR-коду — ${when}`);
  else facts.push(`Последнее чтение — ${when}${b.progress.deviceId === getDeviceId() ? ' · ' + esc(deviceLabel()) : ''}`);
  return `
    <p class="label">Продолжить чтение</p>
    <article class="now">
      <div class="now-top">
        ${coverHtml(b)}
        <div>
          <h2>${esc(b.title)}</h2>
          ${b.author ? `<p class="author">${esc(b.author)}</p>` : ''}
          ${b.snap?.chapter ? `<p class="chapter">${esc(b.snap.chapter)}</p>` : ''}
        </div>
      </div>
      <div class="now-progress"><div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}" aria-label="Прочитано"><i style="width:${p}%"></i></div><span>${p}%</span></div>
      <div class="facts">${facts.map((f) => `<span>${f}</span>`).join('')}</div>
      <button type="button" class="btn btn-primary btn-block" data-open="${b.id}">${icon('play', 18)}Продолжить</button>
    </article>`;
}

function bookRow(b) {
  let state = 'не начата';
  if (finished(b)) state = 'прочитана';
  else if (b.progress) state = pct(b.progress.word, b.words) + '%';
  const bits = [b.author, state].filter(Boolean).map(esc).join(' · ');
  return `<li>
    <button type="button" class="book-open" data-open="${b.id}">${coverHtml(b, true)}<span><span class="t">${esc(b.title)}</span><span class="m">${bits}</span></span></button>
    <button type="button" class="icon-btn" data-more="${b.id}" aria-label="Действия с книгой «${esc(b.title)}»">${icon('ellipsis')}</button>
  </li>`;
}

function noticesHtml() {
  let html = '';
  if (busy) html += `<div class="notice" role="status">${icon('book-open', 20)}<span>${esc(busy)}</span></div>`;
  if (lastError) html += `<div class="notice error" role="alert">${icon('info', 20)}<span>${esc(lastError)}</span><button type="button" class="icon-btn" data-dismiss="error" aria-label="Скрыть">${icon('x', 18)}</button></div>`;
  if (!isPersistent()) {
    html += `<div class="notice">${icon('info', 20)}<span><strong>Это предпросмотр.</strong> Книги и прогресс здесь живут, пока открыта страница. В установленном приложении они хранятся на устройстве.</span></div>`;
  } else if (isIos() && !isStandalone() && !hintDismissed) {
    html += `<div class="notice">${icon('square-plus', 20)}<span><strong>Чтобы «Чтец» открывался как приложение,</strong> нажмите <span class="inl">${icon('share', 16)}</span> «Поделиться» и выберите «На экран „Домой“». Книги добавляйте уже там: у приложения с домашнего экрана своё хранилище.</span><button type="button" class="icon-btn" data-dismiss="hint" aria-label="Скрыть">${icon('x', 18)}</button></div>`;
  }
  return html;
}

function startDemo(host) {
  const box = $('.demo', host);
  if (!box) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let i = 0;
  const show = () => { box.innerHTML = rsvpHtml(DEMO[i % DEMO.length]); i += 1; };
  show();
  if (reduced) return;
  const next = () => {
    const w = DEMO[(i - 1) % DEMO.length];
    demoTimer = setTimeout(() => { show(); next(); }, /[.,]$/.test(w) ? 620 : 330);
  };
  next();
}

export function stopDemo() { clearTimeout(demoTimer); }

export async function renderLibrary() {
  const host = $('#library');
  clearTimeout(demoTimer);
  const books = await listBooks();
  const current = books.find((b) => b.progress && !finished(b));
  const head = `
    <header class="lib-head">
      <h1 class="mark" aria-label="Чтец">Ч<b>т</b>ец</h1>
      <div class="lib-tools">
        <button type="button" class="icon-btn" data-tool="scan" aria-label="Сканировать QR-код с другого устройства">${icon('scan-line')}</button>
        <button type="button" class="icon-btn" data-tool="stats" aria-label="Статистика чтения">${icon('chart-no-axes-column')}</button>
        <button type="button" class="icon-btn" data-tool="settings" aria-label="Настройки">${icon('settings')}</button>
        <button type="button" class="icon-btn" data-tool="add" aria-label="Добавить книгу">${icon('plus', 24)}</button>
      </div>
    </header>`;
  let body;
  if (!books.length) {
    body = `
      <div class="empty">
        <div class="demo" aria-hidden="true"></div>
        <h2>Книга — по одному слову</h2>
        <p>Добавьте книгу из «Файлов»: FB2, EPUB или TXT. Она останется на этом устройстве, а место, где вы остановились, запомнится само.</p>
        <button type="button" class="btn btn-primary" data-tool="add">${icon('file-plus', 18)}Добавить книгу</button>
        <button type="button" class="btn" data-tool="sample">Попробовать на Чехове</button>
        <p class="hint">«Дама с собачкой» — около 20 минут на обычной скорости.</p>
      </div>`;
  } else {
    body = `
      ${current ? nowCard(current) : ''}
      <p class="label">${current ? 'Все книги' : 'Книги'}</p>
      <ul class="books">${books.map(bookRow).join('')}</ul>
      <button type="button" class="btn" data-tool="add">${icon('plus', 18)}Добавить книгу</button>
      <p class="hint lib-foot">Книги и прогресс хранятся только на этом устройстве. Чтобы продолжить на другом, добавьте туда тот же файл и перенесите место QR-кодом.</p>`;
  }
  host.innerHTML = head + noticesHtml() + body;
  startDemo(host);
}

async function addOne(buf, name) {
  const { meta, content } = await importBytes(buf, name);
  const existing = await getBook(meta.id);
  if (existing) return { meta: existing, status: 'exists' };
  const pending = await takePending(meta.id);
  if (pending) {
    meta.progress = { word: Math.max(0, Math.min(meta.words - 1, pending.word)), updatedAt: Date.now(), deviceId: 'remote', via: 'qr' };
  }
  await putContent(meta.id, content);
  await putBook(meta);
  return { meta, status: pending ? 'pending' : 'added' };
}

export async function addFiles(files) {
  const list = [...files];
  if (!list.length || busy) return;
  lastError = '';
  const errors = [];
  let last = null;
  let added = 0;
  for (const file of list) {
    busy = list.length > 1 ? `Читаю файлы: ${file.name}…` : `Читаю «${file.name}»…`;
    if (!isReaderOpen()) await renderLibrary();
    await new Promise((r) => setTimeout(r, 30)); // дать экрану обновиться до тяжёлого разбора
    try {
      const res = await addOne(await file.arrayBuffer(), file.name);
      last = res;
      if (res.status !== 'exists') added += 1;
    } catch (err) {
      if (!(err instanceof ImportError)) console.error(err);
      errors.push(err instanceof ImportError ? `«${file.name}»: ${err.message}` : `«${file.name}»: не получилось прочитать файл.`);
    }
  }
  busy = '';
  lastError = errors.join(' ');
  if (!isReaderOpen()) await renderLibrary();
  if (!last) return;
  if (list.length === 1) {
    const { meta, status } = last;
    const open = { label: 'Открыть', run: () => openBook(meta.id) };
    if (status === 'exists') toast('Эта книга уже есть в библиотеке', open);
    else if (status === 'pending') toast('Книга добавлена, место из QR-кода применено', open);
    else toast(`Книга добавлена: ${fmtNum(meta.words)} ${plural(meta.words, ['слово', 'слова', 'слов'])}`, open);
  } else if (added) {
    toast(`Добавлено книг: ${added}`);
  }
}

export function pickFiles() {
  const input = $('#file-input');
  input.value = '';
  input.click();
}

async function addSample() {
  if (busy) return;
  try {
    busy = 'Открываю пример…';
    await renderLibrary();
    await loadScript('./sample.js');
    const buf = new TextEncoder().encode(window.__chtecSample).buffer;
    const res = await addOne(buf, SAMPLE_NAME);
    busy = '';
    await openBook(res.meta.id);
  } catch (err) {
    console.error(err);
    busy = '';
    lastError = 'Не получилось открыть пример. Проверьте соединение и попробуйте ещё раз.';
    await renderLibrary();
  }
}

export function initLibrary() {
  const host = $('#library');
  host.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-open],[data-more],[data-tool],[data-dismiss]');
    if (!t) return;
    if (t.dataset.open) { openBook(t.dataset.open); return; }
    if (t.dataset.more) {
      const meta = await getBook(t.dataset.more);
      if (meta) showBookActions(meta);
      return;
    }
    if (t.dataset.dismiss === 'error') { lastError = ''; renderLibrary(); return; }
    if (t.dataset.dismiss === 'hint') { hintDismissed = true; kvSet('hintInstall', 1); renderLibrary(); return; }
    switch (t.dataset.tool) {
      case 'add': pickFiles(); break;
      case 'sample': addSample(); break;
      case 'scan': showScan(); break;
      case 'stats': showStats(); break;
      case 'settings': showSettings(); break;
      default: break;
    }
  });
  $('#file-input').addEventListener('change', (e) => addFiles(e.target.files));
  // перетаскивание файлов на компьютере
  document.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    if (!isReaderOpen()) addFiles(e.dataTransfer.files);
  });
  return kvGet('hintInstall', 0).then((v) => { hintDismissed = !!v; });
}
