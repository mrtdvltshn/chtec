import { ICONS } from './icons.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function icon(name, size = 22) {
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

const nf = new Intl.NumberFormat('ru-RU');
export const fmtNum = (n) => nf.format(Math.round(n));

export function plural(n, forms) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  if (b === 1) return forms[0];
  return forms[2];
}

/** 8 мин · 3 ч 42 мин · меньше минуты */
export function fmtDuration(ms) {
  const min = Math.round(ms / 60000);
  if (min < 1) return 'меньше минуты';
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} ч ${m} мин` : `${h} ч`;
}

export function fmtWhen(ts) {
  if (!ts) return '';
  const d = new Date(ts), now = new Date();
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return `сегодня, ${time}`;
  if (diff === 1) return `вчера, ${time}`;
  const opts = { day: 'numeric', month: 'long' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return `${d.toLocaleDateString('ru-RU', opts)}, ${time}`;
}

export const pct = (word, total) => (total > 1 ? Math.min(100, Math.round((word / (total - 1)) * 100)) : 0);

export function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

let toastTimer;
/** Короткое фоновое сообщение внизу экрана. action: { label, run } */
export function toast(message, action, ms = 4200) {
  const host = $('#toast');
  host.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button" class="toast-act">${esc(action.label)}</button>` : ''}`;
  host.hidden = false;
  requestAnimationFrame(() => host.classList.add('show'));
  if (action) $('.toast-act', host).onclick = () => { hideToast(); action.run(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? Math.max(ms, 9000) : ms);
}
export function hideToast() {
  const host = $('#toast');
  host.classList.remove('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { host.hidden = true; }, 220);
}

// ---------- нижние листы / модальные окна
const stack = [];
export function openSheet({ title, body, wide = false, onClose } = {}) {
  const root = el(`
    <div class="sheet-wrap" role="presentation">
      <div class="sheet-backdrop"></div>
      <section class="sheet${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <header class="sheet-head">
          <h2>${esc(title)}</h2>
          <button type="button" class="icon-btn" data-close aria-label="Закрыть">${icon('x')}</button>
        </header>
        <div class="sheet-body"></div>
      </section>
    </div>`);
  const bodyEl = $('.sheet-body', root);
  if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.append(body);
  const prevFocus = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    root.classList.remove('open');
    stack.splice(stack.indexOf(api), 1);
    setTimeout(() => root.remove(), 220);
    onClose?.();
    prevFocus?.focus?.({ preventScroll: true });
  };
  const api = { root, body: bodyEl, close, setTitle: (t) => { $('h2', root).textContent = t; } };
  $('.sheet-backdrop', root).onclick = close;
  $('[data-close]', root).onclick = close;
  $('#sheets').append(root);
  stack.push(api);
  requestAnimationFrame(() => { root.classList.add('open'); $('[data-close]', root).focus({ preventScroll: true }); });
  return api;
}
export const sheetOpen = () => stack.length > 0;
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && stack.length) { e.stopPropagation(); stack[stack.length - 1].close(); }
}, true);

/** Подтверждение опасного действия. Возвращает Promise<boolean>. */
export function confirmSheet({ title, text, confirmLabel, danger = true }) {
  return new Promise((resolve) => {
    let result = false;
    const sheet = openSheet({
      title,
      body: `<p class="sheet-text">${esc(text)}</p>
        <div class="row-actions">
          <button type="button" class="btn" data-no>Отмена</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-yes>${esc(confirmLabel)}</button>
        </div>`,
      onClose: () => resolve(result),
    });
    $('[data-no]', sheet.body).onclick = () => sheet.close();
    $('[data-yes]', sheet.body).onclick = () => { result = true; sheet.close(); };
  });
}

// ---------- ленивая подгрузка дополнительных скриптов (сканер QR, пример книги)
const scripts = new Map();
export function loadScript(src) {
  if (!scripts.has(src)) {
    scripts.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => { scripts.delete(src); s.remove(); reject(new Error('Не загрузился ' + src)); };
      document.head.append(s);
    }));
  }
  return scripts.get(src);
}
