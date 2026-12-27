// Фасад над хранилищем: библиотека, тексты книг, настройки, статистика.
import { createDriver } from './driver.js';

export const DEFAULT_SETTINGS = {
  wpm: 300,
  fontSize: 0, // 0 = подобрать под экран при первом запуске
  font: 'serif', // serif | sans | mono
  theme: 'auto', // auto | paper | light | dark
  anchor: 'red',
  pauses: 'normal', // off | soft | normal | long
  lengthAdapt: true,
  ramp: true,
  countdown: true,
  rewind: true,
  stopAtChapter: false,
  wakeLock: true,
  sleepMin: 0,
};

export const PAUSE_SCALE = { off: 0, soft: 0.6, normal: 1, long: 1.5 };

let driver;
let settings = { ...DEFAULT_SETTINGS };
let deviceId = '';

export async function initStore() {
  driver = await createDriver();
  const saved = await driver.get('kv', 'settings');
  settings = { ...DEFAULT_SETTINGS, ...(saved || {}) };
  deviceId = await driver.get('kv', 'deviceId');
  if (!deviceId) {
    deviceId = Math.random().toString(36).slice(2, 10);
    await driver.put('kv', 'deviceId', deviceId);
  }
  return { persistent: driver.persistent };
}

export const isPersistent = () => !!driver?.persistent;
export const getDeviceId = () => deviceId;

export function deviceLabel() {
  const ua = navigator.userAgent || '';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  return 'это устройство';
}

// ---- настройки
export const getSettings = () => settings;
export async function setSettings(patch) {
  settings = { ...settings, ...patch };
  await driver.put('kv', 'settings', settings);
  return settings;
}

// ---- произвольные значения
export const kvGet = async (key, fallback) => (await driver.get('kv', key)) ?? fallback;
export const kvSet = (key, value) => driver.put('kv', key, value);

// ---- книги
export async function listBooks() {
  const books = await driver.all('books');
  const t = (b) => Math.max(b.progress?.updatedAt || 0, b.addedAt || 0);
  return books.sort((a, b) => t(b) - t(a));
}
export const getBook = (id) => driver.get('books', id);
export const putBook = (meta) => driver.put('books', meta.id, meta);
export const getContent = (id) => driver.get('content', id);
export const putContent = (id, content) => driver.put('content', id, content);
export async function removeBook(id) {
  await driver.del('books', id);
  await driver.del('content', id);
}

// ---- статистика
const dayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export async function getStats() {
  return (await driver.get('kv', 'stats')) || { words: 0, ms: 0, days: {}, finished: [] };
}

export async function addReading(words, ms) {
  if (words <= 0 && ms <= 0) return;
  const st = await getStats();
  st.words += words;
  st.ms += ms;
  const k = dayKey();
  const d = st.days[k] || { w: 0, ms: 0 };
  d.w += words;
  d.ms += ms;
  st.days[k] = d;
  await driver.put('kv', 'stats', st);
}

export async function markFinished(bookId) {
  const st = await getStats();
  if (!st.finished.includes(bookId)) {
    st.finished.push(bookId);
    await driver.put('kv', 'stats', st);
  }
}

export { dayKey };
