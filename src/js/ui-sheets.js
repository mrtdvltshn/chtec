// Листы: настройки, оглавление и закладки, текст вокруг, QR-перенос, статистика, действия с книгой.
import qrcode from 'qrcode-generator';
import { $, $$, esc, icon, fmtDuration, fmtNum, pct, plural, toast, openSheet, confirmSheet, loadScript } from './util.js';
import { getSettings, setSettings, getStats, dayKey, removeBook, listBooks, getBook, getDeviceId } from './store.js';
import { codec, applyRemote } from './sync.js';
import { chapterOf, paraOf } from './text.js';
import { applyTheme, effectiveFontSize, FONT_MIN, FONT_MAX } from './theme.js';
import { readerState, readerSeek, readerSettingsChanged, updateBookMeta, snippetAt, openBook, closeReader, isReaderOpen } from './ui-reader.js';
import { renderLibrary, pickFiles, rsvpHtml } from './ui-library.js';

// ====================================================================== настройки
const seg = (key, options) => `<div class="seg" role="group" data-seg="${key}">${options.map(([v, label]) =>
  `<button type="button" data-v="${v}" aria-pressed="${String(getSettings()[key]) === String(v)}">${label}</button>`).join('')}</div>`;

const sw = (key, name, hint) => `<label class="set-row"><span class="name">${name}${hint ? `<small>${hint}</small>` : ''}</span>
  <span class="switch"><input type="checkbox" data-sw="${key}" ${getSettings()[key] ? 'checked' : ''}><i></i></span></label>`;

const ANCHORS = [['red', 'Красный'], ['orange', 'Оранжевый'], ['blue', 'Синий'], ['green', 'Зелёный']];

export function showSettings() {
  const s = getSettings();
  const sheet = openSheet({
    title: 'Настройки',
    body: `
      <div class="preview-word" aria-hidden="true"></div>
      <section class="set-group">
        <h3>Чтение</h3>
        <div class="set-row col">
          <div class="head"><span class="name">Скорость</span><span class="val" data-out="wpm"></span></div>
          <input type="range" class="range" data-range="wpm" min="50" max="1500" step="25" value="${s.wpm}" aria-label="Скорость, слов в минуту">
        </div>
        <div class="set-row col">
          <div class="head"><span class="name">Размер слова<small>Свой на каждом устройстве</small></span><span class="val" data-out="fontSize"></span></div>
          <input type="range" class="range" data-range="fontSize" min="${FONT_MIN}" max="${FONT_MAX}" step="2" value="${effectiveFontSize()}" aria-label="Размер слова">
        </div>
        <div class="set-row col"><span class="name">Шрифт</span>${seg('font', [['serif', 'С засечками'], ['sans', 'Без засечек'], ['mono', 'Моно']])}</div>
      </section>
      <section class="set-group">
        <h3>Ритм</h3>
        <div class="set-row col"><span class="name">Паузы на знаках и абзацах</span>${seg('pauses', [['off', 'Нет'], ['soft', 'Короче'], ['normal', 'Обычные'], ['long', 'Длиннее']])}</div>
        ${sw('lengthAdapt', 'Длинные слова — дольше')}
        ${sw('ramp', 'Плавный разгон', 'Первые слова после паузы идут медленнее')}
        ${sw('countdown', 'Отсчёт перед стартом')}
        ${sw('rewind', 'Возврат к началу предложения', 'После паузы и при открытии книги')}
        ${sw('stopAtChapter', 'Останавливаться в конце главы')}
      </section>
      <section class="set-group">
        <h3>Вид</h3>
        <div class="set-row col"><span class="name">Тема</span>${seg('theme', [['auto', 'Авто'], ['paper', 'Бумага'], ['light', 'Светлая'], ['dark', 'Тёмная']])}</div>
        <div class="set-row"><span class="name">Цвет якорной буквы</span>
          <div class="swatches" role="group" data-seg="anchor">${ANCHORS.map(([v, label]) =>
            `<button type="button" data-v="${v}" aria-pressed="${s.anchor === v}" aria-label="${label}" style="--c: var(--a-${v})"><i></i></button>`).join('')}</div>
        </div>
      </section>
      <section class="set-group">
        <h3>Сеанс</h3>
        ${sw('wakeLock', 'Не гасить экран во время чтения')}
        <div class="set-row col"><span class="name">Таймер чтения<small>Остановит в конце предложения</small></span>${seg('sleepMin', [[0, 'Нет'], [15, '15 мин'], [20, '20 мин'], [30, '30 мин']])}</div>
      </section>
      <p class="hint">Книги, прогресс и настройки хранятся только на этом устройстве. В сеть ничего не отправляется. Чтец ${esc(__VERSION__)}</p>`,
  });
  const body = sheet.body;
  const paint = () => {
    const cur = getSettings();
    $('[data-out="wpm"]', body).textContent = `${cur.wpm} сл/мин`;
    $('[data-out="fontSize"]', body).textContent = cur.fontSize ? `${cur.fontSize}` : `авто · ${effectiveFontSize()}`;
    const pv = $('.preview-word', body);
    pv.style.fontFamily = 'var(--word-font)';
    pv.style.fontSize = Math.min(effectiveFontSize(), 44) + 'px';
    pv.innerHTML = rsvpHtml('чтение');
  };
  const apply = async (patch) => {
    await setSettings(patch);
    applyTheme();
    readerSettingsChanged();
    paint();
  };
  paint();
  body.addEventListener('input', (e) => {
    const r = e.target.closest('[data-range]');
    if (r) apply({ [r.dataset.range]: Number(r.value) });
  });
  body.addEventListener('change', (e) => {
    const c = e.target.closest('[data-sw]');
    if (c) apply({ [c.dataset.sw]: c.checked });
  });
  body.addEventListener('click', (e) => {
    const b = e.target.closest('[data-seg] button');
    if (!b) return;
    const group = b.parentElement;
    const key = group.dataset.seg;
    $$('button', group).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    apply({ [key]: key === 'sleepMin' ? Number(b.dataset.v) : b.dataset.v });
  });
  return sheet;
}

// ====================================================================== оглавление и закладки
export function showContents(startTab = 'chapters') {
  const R = readerState();
  if (!R) return null;
  const { index } = R;
  let tab = startTab;
  const sheet = openSheet({ title: 'Оглавление', body: '<div></div>' });
  const box = sheet.body.firstElementChild;

  const chaptersHtml = () => {
    if (!index.chapters.length) return '<p class="muted-block">В этом файле нет разметки глав. Перемещаться можно ползунком и закладками.</p>';
    const cur = chapterOf(index, R.player.pos);
    const items = index.chapters.map((c, i) =>
      `<li><button type="button" class="item" data-w="${c.word}" aria-current="${i === cur}"><span class="t">${esc(c.title)}</span><span class="n">${pct(c.word, index.total)}%</span></button></li>`);
    if (index.chapters[0].word > 0) {
      items.unshift(`<li><button type="button" class="item" data-w="0" aria-current="${cur < 0}"><span class="t">Начало книги</span><span class="n">0%</span></button></li>`);
    }
    return `<ul class="plain-list">${items.join('')}</ul>`;
  };
  const bookmarksHtml = () => {
    const marks = [...(R.meta.bookmarks || [])].sort((a, b) => a.word - b.word);
    const list = marks.length
      ? `<ul class="plain-list">${marks.map((m) => {
        const ci = chapterOf(index, m.word);
        const where = [ci >= 0 ? index.chapters[ci].title : '', pct(m.word, index.total) + '%'].filter(Boolean).join(' · ');
        return `<li><button type="button" class="item stack" data-w="${m.word}"><span class="t">${esc(m.text)}</span><span class="n">${esc(where)}</span></button>
          <button type="button" class="icon-btn" data-del="${m.word}" aria-label="Удалить закладку">${icon('trash-2', 20)}</button></li>`;
      }).join('')}</ul>`
      : '<p class="muted-block">Закладок пока нет. Поставьте первую на месте, к которому захочется вернуться.</p>';
    return `<button type="button" class="btn btn-block" data-add>${icon('bookmark-plus', 18)}Поставить закладку здесь</button>${list}`;
  };
  const render = () => {
    const n = (R.meta.bookmarks || []).length;
    box.innerHTML = `
      <div class="seg tabs" role="tablist">
        <button type="button" role="tab" data-tab="chapters" aria-pressed="${tab === 'chapters'}">Главы</button>
        <button type="button" role="tab" data-tab="marks" aria-pressed="${tab === 'marks'}">Закладки${n ? ` · ${n}` : ''}</button>
      </div>
      ${tab === 'chapters' ? chaptersHtml() : bookmarksHtml()}`;
    if (tab === 'chapters') $('[aria-current="true"]', box)?.scrollIntoView({ block: 'center' });
  };
  render();
  box.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-tab],[data-w],[data-del],[data-add]');
    if (!t) return;
    if (t.dataset.tab) { tab = t.dataset.tab; render(); return; }
    if (t.dataset.w !== undefined) { readerSeek(Number(t.dataset.w)); sheet.close(); return; }
    if (t.dataset.del !== undefined) {
      const word = Number(t.dataset.del);
      await updateBookMeta((m) => { m.bookmarks = (m.bookmarks || []).filter((x) => x.word !== word); });
      render();
      return;
    }
    if (t.hasAttribute('data-add')) {
      const word = R.player.pos;
      const text = snippetAt(word);
      await updateBookMeta((m) => {
        m.bookmarks = (m.bookmarks || []).filter((x) => x.word !== word);
        m.bookmarks.push({ word, text, at: Date.now() });
      });
      render();
      toast('Закладка поставлена');
    }
  });
  return sheet;
}

// ====================================================================== текст вокруг
export function showContext() {
  const R = readerState();
  if (!R) return null;
  const { index } = R;
  const pos = R.player.pos;
  const curPara = paraOf(index, pos);
  let from = Math.max(0, curPara - 1);
  const sheet = openSheet({ title: 'Текст рядом', wide: true, body: '<div></div>' });
  const box = sheet.body.firstElementChild;

  const paraHtml = (p) => {
    const a = index.paraStart[p], b = index.paraStart[p + 1];
    let html = '';
    for (let i = a; i < b; i++) html += `<span data-w="${i}"${i === pos ? ' class="cur"' : ''}>${esc(index.words[i])}</span> `;
    const cls = [index.kinds[p] === 'h' ? 'h' : '', p < curPara ? 'past' : ''].filter(Boolean).join(' ');
    return `<p${cls ? ` class="${cls}"` : ''}>${html}</p>`;
  };
  const render = () => {
    let html = from > 0 ? `<button type="button" class="btn btn-quiet ctx-more" data-more>${icon('chevron-left', 18)}Показать раньше</button>` : '';
    html += '<div class="ctx">';
    for (let p = from; p <= curPara; p++) html += paraHtml(p);
    html += '</div><p class="hint">Нажмите на слово, чтобы продолжить с него.</p>';
    box.innerHTML = html;
  };
  render();
  requestAnimationFrame(() => $('.cur', box)?.scrollIntoView({ block: 'center' }));
  box.addEventListener('click', (e) => {
    if (e.target.closest('[data-more]')) {
      const body = sheet.body;
      const before = body.scrollHeight - body.scrollTop;
      from = Math.max(0, from - 3);
      render();
      body.scrollTop = body.scrollHeight - before;
      return;
    }
    const w = e.target.closest('[data-w]');
    if (!w) return;
    readerSeek(Number(w.dataset.w), { exact: true });
    sheet.close();
  });
  return sheet;
}

// ====================================================================== QR: показать
export function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Alphanumeric');
  qr.make();
  const n = qr.getModuleCount();
  const m = 3; // тихая зона
  let d = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + m} ${y + m}h1v1h-1z`;
  }
  const size = n + m * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="QR-код с местом в книге"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

export function showQr(meta, word) {
  const w = Math.max(0, Math.min(meta.words - 1, word ?? meta.progress?.word ?? 0));
  const code = codec.encode({ bookId: meta.id, word: w });
  return openSheet({
    title: 'Продолжить на другом устройстве',
    body: `
      <div class="qr-box">${qrSvg(code.toUpperCase())}</div>
      <div class="qr-cap">
        <strong>${esc(meta.title)}</strong>
        <span>слово ${fmtNum(w + 1)} из ${fmtNum(meta.words)} · ${pct(w, meta.words)}%</span>
      </div>
      <code class="code">${esc(code)}</code>
      <ol class="steps">
        <li>Откройте «Чтец» на другом устройстве. Там должна быть та же книга — тот же файл.</li>
        <li>В библиотеке нажмите «Сканировать» и наведите камеру на этот код.</li>
        <li>Книга откроется на этом же месте.</li>
      </ol>
      <p class="hint" style="margin-top: var(--s4)">В коде только номер книги и номер слова. Текста книги в нём нет.</p>`,
  });
}

// ====================================================================== QR: применить
async function jumpTo(bookId, word, previous) {
  if (isReaderOpen()) await closeReader({ silent: true });
  const res = await applyRemote({ bookId, word, via: 'qr' });
  if (res.status !== 'applied') return res;
  await openBook(bookId);
  if (previous === undefined && res.previous !== res.word) {
    toast(`Место перенесено: слово ${fmtNum(res.word + 1)}`, {
      label: 'Вернуть',
      run: async () => {
        if (isReaderOpen()) await closeReader({ silent: true });
        await applyRemote({ bookId, word: res.previous, via: 'local', deviceId: getDeviceId() });
        await openBook(bookId);
      },
    });
  } else {
    toast('Вы уже на этом месте');
  }
  return res;
}

/** Разобрать код и перейти. Возвращает текст ошибки или '' при успехе. */
async function applyCode(text, sheet) {
  const raw = String(text || '').trim();
  const rec = codec.decode(raw);
  if (!rec) {
    const R = readerState();
    if (R && /^\d{1,9}$/.test(raw)) {
      sheet?.close();
      readerSeek(Math.max(0, Math.min(R.index.total - 1, Number(raw) - 1)));
      return '';
    }
    return 'Это не код «Чтеца». Код выглядит так: CHT1:…:12345';
  }
  const meta = await getBook(rec.bookId);
  if (!meta) {
    await applyRemote({ ...rec, via: 'qr' }); // запомнится и применится, когда книгу добавят
    sheet?.close();
    const s = openSheet({
      title: 'Этой книги здесь пока нет',
      body: `<p class="sheet-text">Код прочитан, но на этом устройстве нет такой книги. Добавьте тот же файл, что и на другом устройстве, — место применится само.</p>
        <div class="row-actions"><button type="button" class="btn" data-no>Позже</button><button type="button" class="btn btn-primary" data-yes>${icon('file-plus', 18)}Добавить книгу</button></div>`,
    });
    $('[data-no]', s.body).onclick = () => s.close();
    $('[data-yes]', s.body).onclick = () => { s.close(); pickFiles(); };
    return '';
  }
  sheet?.close();
  await jumpTo(rec.bookId, rec.word);
  return '';
}

function decodeFrom(source, sw, sh, maxSide, both) {
  const jsQR = window.__chtecScan;
  if (!jsQR || !sw || !sh) return null;
  const k = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k));
  const canvas = decodeFrom.canvas || (decodeFrom.canvas = document.createElement('canvas'));
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  c.drawImage(source, 0, 0, w, h);
  const img = c.getImageData(0, 0, w, h);
  const res = jsQR(img.data, w, h, { inversionAttempts: both ? 'attemptBoth' : 'dontInvert' });
  return res && res.data ? res.data : null;
}

export function showScan() {
  let stream = null;
  let timer = 0;
  let closed = false;
  let handled = false;
  const sheet = openSheet({
    title: 'Сканировать QR-код',
    body: `
      <div class="cam"><video playsinline muted autoplay hidden></video><div class="frame" hidden></div><p data-cam-msg>Включаю камеру…</p></div>
      <div class="stack-btns">
        <label class="btn btn-block">${icon('camera', 18)}Сфотографировать код<input type="file" accept="image/*" capture="environment" data-photo hidden></label>
      </div>
      <label class="field-label" for="scan-code">Или введите код вручную</label>
      <div class="field"><input id="scan-code" type="text" inputmode="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="CHT1:…"><button type="button" class="btn btn-primary" data-go>Перейти</button></div>
      <p class="inline-error" role="alert" data-err></p>`,
    onClose: () => {
      closed = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    },
  });
  const body = sheet.body;
  const video = $('video', body), msg = $('[data-cam-msg]', body), err = $('[data-err]', body);
  const setErr = (t) => { err.textContent = t; };
  const submit = async (text) => {
    if (handled) return true;
    handled = true;
    const problem = await applyCode(text, sheet);
    if (problem) { handled = false; setErr(problem); return false; }
    return true;
  };

  const loop = () => {
    if (closed || handled) return;
    let found = null;
    try {
      if (video.readyState >= 2) found = decodeFrom(video, video.videoWidth, video.videoHeight, 720, false);
    } catch { /* кадр ещё не готов */ }
    if (found && codec.decode(found)) { submit(found); return; }
    if (found) setErr('Это другой QR-код. Нужен код из «Чтеца».');
    timer = setTimeout(loop, 160);
  };

  (async () => {
    try {
      await loadScript('./scan.js');
    } catch {
      msg.textContent = 'Сканер не загрузился. Введите код вручную.';
      return;
    }
    if (closed) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      msg.textContent = 'Камера здесь недоступна. Сфотографируйте код или введите его вручную.';
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
      if (closed) { stream.getTracks().forEach((t) => t.stop()); return; }
      video.srcObject = stream;
      video.hidden = false;
      $('.frame', body).hidden = false;
      msg.hidden = true;
      await video.play().catch(() => {});
      loop();
    } catch {
      msg.textContent = 'Нет доступа к камере. Разрешите его в настройках или сфотографируйте код.';
    }
  })();

  $('[data-photo]', body).addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErr('');
    try {
      await loadScript('./scan.js');
      const url = URL.createObjectURL(file);
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      const found = decodeFrom(img, img.naturalWidth, img.naturalHeight, 1400, true)
        || decodeFrom(img, img.naturalWidth, img.naturalHeight, 700, true);
      URL.revokeObjectURL(url);
      if (!found) { setErr('На снимке не нашлось QR-кода. Попробуйте снять ближе и ровнее.'); return; }
      await submit(found);
    } catch {
      setErr('Не получилось прочитать снимок.');
    }
  });
  const go = () => { setErr(''); submit($('#scan-code', body).value); };
  $('[data-go]', body).onclick = go;
  $('#scan-code', body).addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  return sheet;
}

// ====================================================================== статистика
export async function showStats() {
  const st = await getStats();
  const books = await listBooks();
  const today = st.days[dayKey()] || { w: 0, ms: 0 };
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const rec = st.days[dayKey(d)] || { w: 0, ms: 0 };
    days.push({ label: d.toLocaleDateString('ru-RU', { weekday: 'short' }), ms: rec.ms, today: i === 0 });
  }
  const max = Math.max(1, ...days.map((d) => d.ms));
  const weekMs = days.reduce((a, d) => a + d.ms, 0);
  const speed = st.ms > 30000 ? Math.round(st.words / (st.ms / 60000)) : 0;
  const mins = (ms) => (ms < 60000 ? (ms > 0 ? '< 1 мин' : '0 мин') : fmtDuration(ms));
  const stat = (value, label) => `<div class="stat"><b>${value}</b><span>${label}</span></div>`;
  const body = !st.ms
    ? '<p class="muted-block">Здесь появится время чтения, число слов и прочитанные книги. Статистика считается на этом устройстве.</p>'
    : `
      <p class="label">Сегодня</p>
      <div class="stat-grid">${stat(mins(today.ms), 'чтения')}${stat(fmtNum(today.w), plural(today.w, ['слово', 'слова', 'слов']))}</div>
      <p class="label">Неделя · ${mins(weekMs)}</p>
      <div class="week" aria-hidden="true">${days.map((d) => `<div class="${d.today ? 'today' : ''}"><i style="height:${Math.round((d.ms / max) * 100)}%"></i></div>`).join('')}</div>
      <div class="week-labels" aria-hidden="true">${days.map((d) => `<span>${esc(d.label)}</span>`).join('')}</div>
      <p class="label">За всё время</p>
      <div class="stat-grid">
        ${stat(mins(st.ms), 'чтения')}
        ${stat(fmtNum(st.words), plural(st.words, ['слово', 'слова', 'слов']))}
        ${stat(fmtNum(st.finished.length), `${plural(st.finished.length, ['книга прочитана', 'книги прочитаны', 'книг прочитано'])} из ${books.length}`)}
        ${stat(speed ? fmtNum(speed) : '—', 'слов в минуту в среднем')}
      </div>
      <p class="hint">С учётом пауз на знаках, поэтому средняя скорость ниже выставленной.</p>`;
  return openSheet({ title: 'Статистика', body });
}

// ====================================================================== действия с книгой
export function showBookActions(meta) {
  const fmt = { fb2: 'FB2', epub: 'EPUB', txt: 'TXT' }[meta.format] || String(meta.format || '').toUpperCase();
  const info = [meta.author, fmt, `${fmtNum(meta.words)} ${plural(meta.words, ['слово', 'слова', 'слов'])}`].filter(Boolean).join(' · ');
  const done = !!meta.progress && meta.progress.word >= meta.words - 1;
  const sheet = openSheet({
    title: 'Книга',
    body: `
      <div class="qr-cap" style="text-align: left"><strong>${esc(meta.title)}</strong><span>${esc(info)}</span></div>
      <div class="stack-btns">
        <button type="button" class="btn btn-primary btn-block" data-a="${done ? 'restart' : 'read'}">${icon('play', 18)}${done ? 'Читать сначала' : meta.progress ? 'Продолжить' : 'Читать'}</button>
        <button type="button" class="btn btn-block" data-a="qr">${icon('qr-code', 18)}QR-код для другого устройства</button>
        <button type="button" class="btn btn-quiet btn-block" data-a="del">${icon('trash-2', 18)}Удалить с этого устройства</button>
      </div>`,
  });
  sheet.body.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    sheet.close();
    if (a === 'read') openBook(meta.id);
    else if (a === 'restart') {
      await applyRemote({ bookId: meta.id, word: 0, via: 'local', deviceId: getDeviceId() });
      openBook(meta.id);
    }
    else if (a === 'qr') showQr(meta);
    else if (a === 'del') {
      const ok = await confirmSheet({
        title: 'Удалить книгу?',
        text: `«${meta.title}» и место, где вы остановились, исчезнут с этого устройства. Файл в «Файлах» останется.`,
        confirmLabel: 'Удалить',
      });
      if (!ok) return;
      await removeBook(meta.id);
      await renderLibrary();
      toast('Книга удалена');
    }
  });
  return sheet;
}
