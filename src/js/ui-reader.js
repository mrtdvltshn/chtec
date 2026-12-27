// Экран чтения: одно слово, якорная буква, панель управления на паузе.
import { $, esc, icon, fmtDuration, fmtNum, pct, toast, sheetOpen } from './util.js';
import {
  buildIndex, computeTiming, chapterOf, chapterEnd, paraOf,
  sentenceStart, nextSentence, prevSentence, splitAtAnchor,
} from './text.js';
import { Player } from './engine.js';
import { getSettings, setSettings, getBook, getContent, putBook, PAUSE_SCALE, addReading, markFinished } from './store.js';
import { commitLocal } from './sync.js';
import { effectiveFontSize, FONT_STACK, FONT_MIN, FONT_MAX } from './theme.js';
import { showSettings, showContents, showContext, showQr } from './ui-sheets.js';
import { renderLibrary, stopDemo } from './ui-library.js';

const PIVOT = 0.36; // совпадает с --pivot в CSS
const WPM_MIN = 50, WPM_MAX = 1500, WPM_STEP = 25;
const SAVE_EVERY = 2500;

let R = null; // текущий сеанс чтения
let ui = null;
let queue = Promise.resolve(); // все записи в хранилище идут по очереди
let historyPushed = false;
const ctx = document.createElement('canvas').getContext('2d');

export const readerState = () => R;
export const isReaderOpen = () => !!R;

function mount() {
  const host = $('#reader');
  if (ui) return;
  host.innerHTML = `
    <div class="rd-stage" role="button" tabindex="0" aria-label="Коснитесь, чтобы начать или остановить чтение">
      <div class="rsvp">
        <div class="rsvp-guide top"></div>
        <div class="rsvp-line"><span class="rsvp-anchor"><span class="rsvp-l"></span><span class="rsvp-c"></span><span class="rsvp-r"></span></span></div>
        <div class="rsvp-guide bottom"></div>
      </div>
    </div>
    <div class="rd-note" aria-live="polite"></div>
    <header class="rd-top">
      <button type="button" class="icon-btn" data-act="back" aria-label="В библиотеку">${icon('chevron-left', 26)}</button>
      <div class="rd-titles"><div class="t"></div><div class="c"></div></div>
      <button type="button" class="icon-btn" data-act="context" aria-label="Показать текст вокруг">${icon('text')}</button>
      <button type="button" class="icon-btn" data-act="contents" aria-label="Оглавление и закладки">${icon('list')}</button>
      <button type="button" class="icon-btn" data-act="qr" aria-label="Продолжить на другом устройстве">${icon('qr-code')}</button>
      <button type="button" class="icon-btn" data-act="settings" aria-label="Настройки">${icon('settings')}</button>
    </header>
    <div class="rd-bottom">
      <input type="range" class="scrub" min="0" max="1" step="1" value="0" aria-label="Место в книге">
      <div class="rd-meta"><span data-left></span><span><b data-pct></b></span></div>
      <div class="transport">
        <button type="button" class="icon-btn" data-act="para-back" aria-label="К началу абзаца">${icon('skip-back')}</button>
        <button type="button" class="icon-btn" data-act="sent-back" aria-label="На предложение назад">${icon('rewind')}</button>
        <button type="button" class="play-btn" data-act="play" aria-label="Читать">${icon('play', 28)}</button>
        <button type="button" class="icon-btn" data-act="sent-fwd" aria-label="На предложение вперёд">${icon('fast-forward')}</button>
        <button type="button" class="icon-btn" data-act="para-fwd" aria-label="К следующему абзацу">${icon('skip-forward')}</button>
      </div>
      <div class="tune">
        <div class="stepper" role="group" aria-label="Скорость">
          <button type="button" class="icon-btn" data-act="slower" aria-label="Медленнее">${icon('minus', 20)}</button>
          <output data-wpm></output>
          <button type="button" class="icon-btn" data-act="faster" aria-label="Быстрее">${icon('plus', 20)}</button>
        </div>
        <div class="stepper compact" role="group" aria-label="Размер слова">
          <button type="button" class="icon-btn" data-act="smaller" aria-label="Мельче">${icon('minus', 20)}</button>
          <output data-fs></output>
          <button type="button" class="icon-btn" data-act="bigger" aria-label="Крупнее">${icon('plus', 20)}</button>
        </div>
      </div>
      <div class="timer-chip" data-timer hidden></div>
    </div>
    <div class="rd-hair"><i></i></div>`;
  const line = $('.rsvp-line', host);
  const mk = (sel) => { const n = $(sel, host); const t = document.createTextNode(''); n.append(t); return t; };
  ui = {
    host, line,
    stage: $('.rd-stage', host),
    anchor: $('.rsvp-anchor', host),
    l: mk('.rsvp-l'), c: mk('.rsvp-c'), r: mk('.rsvp-r'),
    note: $('.rd-note', host),
    title: $('.rd-titles .t', host), chapter: $('.rd-titles .c', host),
    scrub: $('.scrub', host), left: $('[data-left]', host), pct: $('[data-pct]', host),
    wpm: $('[data-wpm]', host), fs: $('[data-fs]', host), timer: $('[data-timer]', host),
    hair: $('.rd-hair i', host),
  };

  ui.stage.addEventListener('click', toggle);
  ui.stage.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); toggle(); } });
  host.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (b && R) act(b.dataset.act);
  });
  ui.scrub.addEventListener('input', () => {
    if (!R) return;
    clearNote();
    R.player.seek(Number(ui.scrub.value));
    refreshPanel(true);
  });
  ui.scrub.addEventListener('change', () => {
    if (!R) return;
    R.player.seek(sentenceStart(R.timing, Number(ui.scrub.value)));
    R.fresh = true;
    refreshPanel();
    save();
  });
  window.addEventListener('resize', () => { if (R) applyFont(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); });
  window.addEventListener('pagehide', suspend);
  document.addEventListener('keydown', onKey);
  window.addEventListener('popstate', () => {
    if (R && historyPushed) { historyPushed = false; closeReader({ viaHistory: true }); }
  });
}

// ---------- слово на экране
function showWord(i) {
  const { index } = R;
  if (i < R.paraA || i >= R.paraB) {
    const p = paraOf(index, i);
    R.paraA = index.paraStart[p];
    R.paraB = index.paraStart[p + 1];
    const heading = index.kinds[p] === 'h';
    if (heading !== R.heading) {
      R.heading = heading;
      ui.line.classList.toggle('is-heading', heading);
      setCanvasFont();
    }
  }
  const [l, a, r] = splitAtAnchor(index.words[i]);
  ui.l.nodeValue = l; ui.c.nodeValue = a; ui.r.nodeValue = r;
  // длинное слово не должно вылезать за край — уменьшаем только его
  const wa = ctx.measureText(a).width / 2;
  const needL = l ? ctx.measureText(l).width + wa : wa;
  const needR = r ? ctx.measureText(r).width + wa : wa;
  const k = Math.min(1, R.availL / needL, R.availR / needR);
  const size = k < 1 ? Math.max(12, Math.floor(R.fs * k)) : R.fs;
  if (size !== R.curSize) {
    R.curSize = size;
    ui.anchor.style.fontSize = size === R.fs ? '' : size + 'px';
  }
  if (R.blank) { R.blank = false; ui.line.classList.remove('blank'); }
}

function setCanvasFont() {
  const family = FONT_STACK[getSettings().font] || FONT_STACK.serif;
  ctx.font = `${R.heading ? 700 : 500} ${R.fs}px ${family}`;
}

function applyFont() {
  R.fs = effectiveFontSize();
  ui.host.style.setProperty('--fs', R.fs + 'px');
  const w = ui.line.clientWidth || Math.min(window.innerWidth - 40, 860);
  R.availL = w * PIVOT - 2;
  R.availR = w * (1 - PIVOT) - 2;
  R.curSize = R.fs;
  ui.anchor.style.fontSize = '';
  setCanvasFont();
  ui.fs.textContent = R.fs;
  showWord(R.player.pos);
}

// ---------- панель
function leftHtml() {
  const { index, timing, player } = R;
  const pos = player.pos, k = 60000 / player.wpm;
  const book = (timing.cum[index.total] - timing.cum[pos]) * k;
  if (index.chapters.length < 2) return `До конца книги — <b>${fmtDuration(book)}</b>`;
  const ch = (timing.cum[chapterEnd(index, pos)] - timing.cum[pos]) * k;
  return `До конца главы — <b>${fmtDuration(ch)}</b> · книги — <b>${fmtDuration(book)}</b>`;
}

function refreshPanel(light = false) {
  const { index, player } = R;
  const pos = player.pos, total = index.total;
  const fill = total > 1 ? (pos / (total - 1)) * 100 : 0;
  ui.scrub.style.setProperty('--fill', fill + '%');
  ui.pct.textContent = pct(pos, total) + '%';
  ui.left.innerHTML = leftHtml();
  const ci = chapterOf(index, pos);
  ui.chapter.textContent = ci >= 0 ? index.chapters[ci].title : `Слово ${fmtNum(pos + 1)} из ${fmtNum(total)}`;
  if (light) return;
  ui.scrub.value = pos;
  ui.hair.style.width = fill + '%';
  ui.wpm.innerHTML = `${player.wpm} <small>сл/мин</small>`;
  ui.fs.textContent = R.fs;
  const s = getSettings();
  if (s.sleepMin > 0) {
    const leftMs = Math.max(0, s.sleepMin * 60000 - R.timerUsed);
    ui.timer.hidden = false;
    ui.timer.textContent = `Таймер чтения: осталось ${fmtDuration(leftMs)}`;
  } else ui.timer.hidden = true;
}

function setNote(html) { ui.note.innerHTML = html; }
function clearNote() { if (ui.note.firstChild) ui.note.innerHTML = ''; }

// ---------- воспроизведение
function tick(now) {
  const d = Math.min(5000, Math.max(0, now - R.t0));
  R.t0 = now;
  R.sessMs += d;
  R.timerUsed += d;
}

function onWord(pos) {
  showWord(pos);
  if (!R.player.playing) return;
  const now = performance.now();
  tick(now);
  if ((pos & 15) === 0) ui.hair.style.width = (pos / Math.max(1, R.index.total - 1)) * 100 + '%';
  if (now - R.lastSave > SAVE_EVERY) save();
  const sleep = getSettings().sleepMin;
  if (sleep > 0 && R.timerUsed >= sleep * 60000 && R.timing.sent[pos]) R.player.pause('timer');
}

function onState(playing, reason) {
  ui.host.classList.toggle('playing', playing);
  $('[data-act="play"]', ui.host).setAttribute('aria-label', playing ? 'Пауза' : 'Читать');
  if (playing) { wake(true); return; }
  tick(performance.now());
  R.pausedAt = performance.now();
  wake(false);
  if (R.blank) { R.blank = false; ui.line.classList.remove('blank'); }
  refreshPanel();
  save();
  const { index, player } = R;
  if (reason === 'end') {
    markFinished(R.meta.id);
    setNote(`<strong>Книга прочитана</strong>${esc(R.meta.title)}<br><button type="button" class="btn" data-act="back">В библиотеку</button>`);
  } else if (reason === 'chapter') {
    const ci = chapterOf(index, player.pos);
    setNote(`<strong>Глава закончилась</strong>Дальше — ${esc(ci >= 0 ? index.chapters[ci].title : 'следующая глава')}`);
  } else if (reason === 'timer') {
    const min = getSettings().sleepMin;
    R.timerUsed = 0;
    setNote(`<strong>Таймер</strong>${min} мин чтения позади. Можно продолжить или остановиться здесь.`);
    refreshPanel();
  }
}

function cancelCountdown() {
  if (!R || !R.counting) return false;
  clearTimeout(R.counting);
  R.counting = 0;
  ui.host.classList.remove('counting');
  clearNote();
  return true;
}

function startCountdown() {
  let n = 3;
  ui.host.classList.add('counting');
  const step = () => {
    if (!R) return;
    if (n === 0) {
      R.counting = 0;
      ui.host.classList.remove('counting');
      clearNote();
      R.t0 = performance.now();
      R.player.play();
      return;
    }
    setNote(`<span class="dots" aria-label="Начинаем">${[1, 2, 3].map((i) => `<i class="${i > n ? 'off' : ''}"></i>`).join('')}</span>`);
    n -= 1;
    R.counting = setTimeout(step, 330);
  };
  step();
}

function requestPlay() {
  if (!R || R.player.playing || R.counting) return;
  clearNote();
  const s = getSettings();
  if (s.rewind && !R.exact && (R.fresh || performance.now() - R.pausedAt > 3000)) {
    const st = sentenceStart(R.timing, R.player.pos);
    if (st !== R.player.pos) R.player.seek(st);
  }
  R.fresh = false;
  R.exact = false;
  if (s.countdown) startCountdown();
  else { R.t0 = performance.now(); R.player.play(); }
}

function toggle() {
  if (!R) return;
  if (cancelCountdown()) return;
  if (R.player.playing) R.player.pause('user');
  else requestPlay();
}

function suspend() {
  if (!R) return;
  cancelCountdown();
  if (R.player.playing) R.player.pause('hidden');
  else save();
}

async function wake(on) {
  const session = R;
  try {
    if (on) {
      if (__PREVIEW__ || !getSettings().wakeLock || !navigator.wakeLock || session.wake) return;
      const lock = await navigator.wakeLock.request('screen');
      if (R !== session || !session.player.playing) { lock.release().catch(() => {}); return; }
      session.wake = lock;
    } else if (session.wake) {
      const lock = session.wake;
      session.wake = null;
      await lock.release();
    }
  } catch { /* экран просто будет гаснуть по системному таймеру */ }
}

// ---------- сохранение
function snapshot() {
  const { index, timing, player } = R;
  const pos = player.pos;
  const ci = chapterOf(index, pos);
  return {
    chapter: ci >= 0 ? index.chapters[ci].title : '',
    chUnits: index.chapters.length > 1 ? timing.cum[chapterEnd(index, pos)] - timing.cum[pos] : 0,
    bookUnits: timing.cum[index.total] - timing.cum[pos],
  };
}

function save() {
  if (!R) return queue;
  const session = R;
  const id = session.meta.id, pos = session.player.pos;
  const words = session.sessWords, ms = session.sessMs;
  session.sessWords = 0;
  session.sessMs = 0;
  session.lastSave = performance.now();
  if (pos === session.savedPos && !words && ms < 1000) { session.sessMs = ms; return queue; }
  session.savedPos = pos;
  const snap = snapshot();
  queue = queue.then(async () => {
    const m = await commitLocal(id, pos, { snap });
    if (m && R === session) session.meta = m;
    await addReading(words, ms);
  }).catch((e) => console.warn('Не удалось сохранить прогресс', e));
  return queue;
}

/** Изменить запись книги (закладки и т.п.), не сталкиваясь с автосохранением. */
export function updateBookMeta(fn) {
  const session = R;
  if (!session) return queue;
  const id = session.meta.id;
  queue = queue.then(async () => {
    const m = await getBook(id);
    if (!m) return;
    fn(m);
    await putBook(m);
    if (R === session) session.meta = m;
  }).catch((e) => console.warn(e));
  return queue;
}

// ---------- действия
function seekTo(word, { exact = false } = {}) {
  cancelCountdown();
  if (R.player.playing) R.player.pause('user');
  clearNote();
  R.player.seek(word);
  R.exact = exact;
  R.fresh = !exact;
  refreshPanel();
  save();
}
export function readerSeek(word, opts) { if (R) seekTo(word, opts); }

function setWpm(v) {
  const wpm = Math.max(WPM_MIN, Math.min(WPM_MAX, Math.round(v / WPM_STEP) * WPM_STEP));
  if (wpm === R.player.wpm) return;
  R.player.wpm = wpm;
  setSettings({ wpm });
  refreshPanel();
  if (R.player.playing) toast(`${wpm} слов в минуту`, null, 1200);
}

function setFontSize(px) {
  const fontSize = Math.max(FONT_MIN, Math.min(FONT_MAX, px));
  setSettings({ fontSize });
  applyFont();
}

function act(name) {
  const { index, timing, player } = R;
  const pos = player.pos;
  switch (name) {
    case 'play': toggle(); break;
    case 'back': closeReader(); break;
    case 'sent-back': seekTo(prevSentence(timing, pos), { exact: true }); break;
    case 'sent-fwd': seekTo(nextSentence(timing, pos, index.total), { exact: true }); break;
    case 'para-back': {
      const p = paraOf(index, pos);
      seekTo(pos > index.paraStart[p] || p === 0 ? index.paraStart[p] : index.paraStart[p - 1], { exact: true });
      break;
    }
    case 'para-fwd': {
      const p = paraOf(index, pos);
      if (p + 1 < index.paraCount) seekTo(index.paraStart[p + 1], { exact: true });
      break;
    }
    case 'slower': setWpm(player.wpm - WPM_STEP); break;
    case 'faster': setWpm(player.wpm + WPM_STEP); break;
    case 'smaller': setFontSize(R.fs - 2); break;
    case 'bigger': setFontSize(R.fs + 2); break;
    case 'context': showContext(); break;
    case 'contents': showContents(); break;
    case 'qr': save().then(() => R && showQr(R.meta, R.player.pos)); break;
    case 'settings': showSettings(); break;
    default: break;
  }
}

function onKey(e) {
  if (!R || sheetOpen() || e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  const { index, timing, player } = R;
  switch (e.key) {
    case ' ':
      if (tag === 'BUTTON') return;
      e.preventDefault(); toggle(); break;
    case 'ArrowLeft': e.preventDefault(); seekTo(prevSentence(timing, player.pos), { exact: true }); break;
    case 'ArrowRight': e.preventDefault(); seekTo(nextSentence(timing, player.pos, index.total), { exact: true }); break;
    case 'ArrowUp': e.preventDefault(); setWpm(player.wpm + WPM_STEP); break;
    case 'ArrowDown': e.preventDefault(); setWpm(player.wpm - WPM_STEP); break;
    case 'Escape':
      if (!cancelCountdown()) { if (player.playing) player.pause('user'); else closeReader(); }
      break;
    default: break;
  }
}

/** Настройки поменялись — подхватить без перезапуска книги. */
export function readerSettingsChanged() {
  if (!R) return;
  const s = getSettings();
  const key = `${s.pauses}|${s.lengthAdapt}`;
  if (key !== R.timingKey) {
    R.timingKey = key;
    R.timing = computeTiming(R.index, { pauseScale: PAUSE_SCALE[s.pauses] ?? 1, lengthAdapt: s.lengthAdapt });
    R.player.setTiming(R.timing);
  }
  R.player.wpm = s.wpm;
  R.player.ramp = s.ramp;
  R.player.stopAtChapter = s.stopAtChapter;
  if (s.sleepMin !== R.sleepMin) { R.sleepMin = s.sleepMin; R.timerUsed = 0; }
  applyFont();
  refreshPanel();
}

/** Короткая цитата для закладки: с начала предложения, несколько слов. */
export function snippetAt(word) {
  const { index, timing } = R;
  const a = sentenceStart(timing, word);
  const b = Math.min(index.total, Math.min(index.paraStart[paraOf(index, a) + 1], a + 9));
  const text = index.words.slice(a, b).join(' ');
  return b < index.total && b === a + 9 ? text + '…' : text;
}

// ---------- открыть / закрыть
export async function openBook(id) {
  if (R) await closeReader({ silent: true });
  const meta = await getBook(id);
  const content = meta && await getContent(id);
  if (!meta || !content) { toast('Не получилось открыть книгу. Попробуйте добавить файл заново.'); return false; }
  mount();
  const s = getSettings();
  const index = buildIndex(content);
  const timingKey = `${s.pauses}|${s.lengthAdapt}`;
  const timing = computeTiming(index, { pauseScale: PAUSE_SCALE[s.pauses] ?? 1, lengthAdapt: s.lengthAdapt });
  const player = new Player({
    onWord,
    onBlank: () => { R.blank = true; ui.line.classList.add('blank'); },
    onAdvance: (n) => { R.sessWords += n; },
    onState,
  });
  player.setBook(index, timing);
  player.wpm = s.wpm;
  player.ramp = s.ramp;
  player.stopAtChapter = s.stopAtChapter;
  const start = Math.max(0, Math.min(index.total - 1, meta.progress?.word ?? 0));
  R = {
    meta, index, timing, timingKey, player,
    fs: 40, availL: 100, availR: 200, curSize: 0, heading: false, paraA: 1, paraB: 0, blank: false,
    fresh: true, exact: false, pausedAt: performance.now(), counting: 0, wake: null,
    t0: 0, sessWords: 0, sessMs: 0, lastSave: performance.now(), savedPos: meta.progress ? start : -1,
    sleepMin: s.sleepMin, timerUsed: 0,
  };
  stopDemo();
  $('#library').hidden = true;
  ui.host.hidden = false;
  ui.host.classList.remove('playing', 'counting');
  ui.title.textContent = meta.title;
  ui.scrub.max = Math.max(1, index.total - 1);
  ui.line.classList.remove('is-heading', 'blank');
  clearNote();
  player.pos = start;
  applyFont();
  refreshPanel();
  if (!meta.progress) setNote('Коснитесь экрана, чтобы начать. Ещё одно касание — пауза.');
  if (!historyPushed) {
    try { history.pushState({ chtec: 'reader' }, ''); historyPushed = true; } catch { historyPushed = false; }
  }
  document.fonts?.ready?.then(() => { if (R && R.meta.id === id) applyFont(); });
  return true;
}

export async function closeReader({ silent = false, viaHistory = false } = {}) {
  if (!R) return;
  cancelCountdown();
  if (R.player.playing) R.player.pause('user');
  const pending = save();
  wake(false);
  R = null;
  await pending;
  ui.host.hidden = true;
  if (historyPushed && !viaHistory && !silent) {
    historyPushed = false;
    try { history.back(); } catch { /* нет истории — не страшно */ }
  }
  if (!silent) {
    $('#library').hidden = false;
    await renderLibrary();
  }
}
