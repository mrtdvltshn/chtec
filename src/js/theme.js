// Тема, цвет якорной буквы, шрифт и размер слова.
import { getSettings } from './store.js';

const WORD_FONT = { serif: 'var(--font-serif)', sans: 'var(--font-ui)', mono: 'var(--font-mono)' };
/** Те же семейства для измерения ширины слова на canvas. */
export const FONT_STACK = {
  serif: "'Literata', 'Iowan Old Style', Georgia, serif",
  sans: "'Onest', system-ui, -apple-system, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, Menlo, monospace",
};
const BG = { paper: '#f3eee3', light: '#f7f7f5', dark: '#161412' };
const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

export function resolvedTheme() {
  const t = getSettings().theme;
  if (t === 'auto') return mq && mq.matches ? 'dark' : 'paper';
  return BG[t] ? t : 'paper';
}

export function applyTheme() {
  const s = getSettings();
  const theme = resolvedTheme();
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.anchor = s.anchor;
  root.style.setProperty('--word-font', WORD_FONT[s.font] || WORD_FONT.serif);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BG[theme]);
}

export const FONT_MIN = 20;
export const FONT_MAX = 120;
/** Размер слова: свой на каждом устройстве; 0 в настройках — подобрать под экран. */
export function effectiveFontSize() {
  const s = getSettings().fontSize;
  if (s) return Math.max(FONT_MIN, Math.min(FONT_MAX, s));
  const w = Math.min(window.innerWidth || 375, 900);
  return Math.round(Math.max(32, Math.min(60, w * 0.095)));
}

mq?.addEventListener?.('change', () => applyTheme());
