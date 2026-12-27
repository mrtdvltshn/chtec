// Перенос прогресса между устройствами.
//
// Единица обмена — ProgressRecord { bookId, word, updatedAt, deviceId, via }.
// Сейчас запись переносится вручную через QR-код (в коде только bookId и word).
// Автоматическая синхронизация добавляется как ещё один «транспорт»:
//   registerTransport({ id, push(record) {...}, start(onRemote) {...} })
// push вызывается при каждом локальном сохранении, onRemote(record) — когда пришла
// запись с другого устройства. Экран чтения и хранилище менять не придётся.
import { getBook, putBook, kvGet, kvSet, getDeviceId } from './store.js';

const PREFIX = 'CHT1';
const transports = [];
const listeners = new Set();

export const codec = {
  /** { bookId, word } -> строка для QR. Только идентификатор книги и номер слова. */
  encode({ bookId, word }) {
    return `${PREFIX}:${bookId}:${word}`;
  },
  decode(text) {
    const m = String(text || '').trim().match(/^CHT1:([0-9a-f]{16}):(\d{1,9})$/i);
    if (!m) return null;
    return { bookId: m[1].toLowerCase(), word: Number(m[2]) };
  },
};

export function registerTransport(t) {
  transports.push(t);
  t.start?.((record) => applyRemote(record));
}

export function onRemoteApplied(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Локальное сохранение позиции. extra — доп. поля книги (снимок для библиотеки). */
export async function commitLocal(bookId, word, extra) {
  const meta = await getBook(bookId);
  if (!meta) return null;
  const record = { bookId, word, updatedAt: Date.now(), deviceId: getDeviceId(), via: 'local' };
  meta.progress = { word, updatedAt: record.updatedAt, deviceId: record.deviceId, via: 'local' };
  if (extra) Object.assign(meta, extra);
  await putBook(meta);
  for (const t of transports) {
    try { t.push?.(record); } catch (e) { console.warn('transport push', t.id, e); }
  }
  return meta;
}

/**
 * Позиция пришла с другого устройства (сейчас — из QR).
 * Возвращает { status: 'applied' | 'missing', meta?, previous? }.
 */
export async function applyRemote(record) {
  const meta = await getBook(record.bookId);
  if (!meta) {
    const pending = await kvGet('pending', {});
    pending[record.bookId] = { word: record.word, at: Date.now() };
    await kvSet('pending', pending);
    return { status: 'missing' };
  }
  const previous = meta.progress?.word ?? 0;
  const word = Math.max(0, Math.min(meta.words - 1, record.word));
  meta.progress = {
    word,
    updatedAt: record.updatedAt || Date.now(),
    deviceId: record.deviceId || 'remote',
    via: record.via || 'qr',
  };
  meta.snap = null; // снимок «осталось времени» пересчитается при открытии
  await putBook(meta);
  const result = { status: 'applied', meta, previous, word };
  for (const fn of listeners) fn(result);
  return result;
}

/** Если для только что добавленной книги ждал перенос — отдать его. */
export async function takePending(bookId) {
  const pending = await kvGet('pending', {});
  const p = pending[bookId];
  if (!p) return null;
  delete pending[bookId];
  await kvSet('pending', pending);
  return p;
}
