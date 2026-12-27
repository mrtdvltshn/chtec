// Текстовое ядро: разбиение на слова, якорная буква, тайминг.
// ВАЖНО: правила tokenizePara определяют нумерацию слов, которой обмениваются
// устройства через QR. Менять их можно только вместе с TOKENIZER_VERSION.
export const TOKENIZER_VERSION = 1;

const LETTER = /[\p{L}\p{N}]/u;
const COMBINING = /[\u0300-\u036f]/;
const SENT_END = /[.!?…]+[»”“"')\]]*$/;
const CLOSERS = /[»”“"')\]\s—–-]+$/u;

/** Абзац (пробелы уже нормализованы) -> слова. Знаки без букв приклеиваются к соседнему слову. */
export function tokenizePara(p) {
  const raw = p.split(' ');
  const out = [];
  let carry = '';
  for (const t of raw) {
    if (!t) continue;
    if (LETTER.test(t)) {
      out.push(carry ? carry + ' ' + t : t);
      carry = '';
    } else {
      carry = carry ? carry + ' ' + t : t;
    }
  }
  if (carry) {
    if (out.length) out[out.length - 1] += ' ' + carry;
    else out.push(carry);
  }
  return out;
}

/** content {paras, kinds, chapters} -> индекс книги для воспроизведения. */
export function buildIndex(content) {
  const { paras, kinds } = content;
  const words = [];
  const paraStart = new Uint32Array(paras.length + 1);
  for (let i = 0; i < paras.length; i++) {
    paraStart[i] = words.length;
    const toks = tokenizePara(paras[i]);
    for (let j = 0; j < toks.length; j++) words.push(toks[j]);
  }
  paraStart[paras.length] = words.length;
  const chapters = [];
  for (const c of content.chapters || []) {
    if (c.para < 0 || c.para >= paras.length) continue;
    const word = paraStart[c.para];
    if (chapters.length && chapters[chapters.length - 1].word === word) continue;
    chapters.push({ title: c.title, para: c.para, word });
  }
  chapters.sort((a, b) => a.word - b.word);
  return { words, paraStart, kinds: kinds || '', chapters, total: words.length, paraCount: paras.length };
}

export function paraOf(index, w) {
  const ps = index.paraStart;
  let lo = 0, hi = index.paraCount - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ps[mid] <= w) lo = mid; else hi = mid - 1;
  }
  return lo;
}

export function chapterOf(index, w) {
  const ch = index.chapters;
  let lo = 0, hi = ch.length - 1, res = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ch[mid].word <= w) { res = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return res;
}

export function chapterEnd(index, w) {
  const c = chapterOf(index, w);
  return c + 1 < index.chapters.length ? index.chapters[c + 1].word : index.total;
}

function coreLength(tok) {
  let n = 0;
  for (let i = 0; i < tok.length; i++) if (LETTER.test(tok[i])) n++;
  return n;
}

function endsSentence(tok) {
  if (!SENT_END.test(tok)) return false;
  const m = tok.match(/([\p{L}\p{N}]+)\.[»”“"')\]]*$/u);
  if (m && m[1].length === 1 && /\p{L}/u.test(m[1])) return false; // инициалы и сокращения: «А.», «г.»
  return true;
}

function startsLower(tok) {
  const m = tok.match(/[\p{L}\p{N}]/u);
  return !!m && /\p{Ll}/u.test(m[0]);
}

const startsWithDash = (tok) => /^[—–-]\s/.test(tok) || tok === '—';

/**
 * Длительности показа в «единицах» (1 = базовый интервал слова при выбранной скорости).
 * dur[i] — сколько держится слово, gap[i] — пустая пауза после него,
 * cum[i] — сумма всего до слова i (для расчёта оставшегося времени), sent[i] — начало предложения.
 */
export function computeTiming(index, opts = {}) {
  const s = opts.pauseScale ?? 1;
  const lengthAdapt = opts.lengthAdapt ?? true;
  const { words, paraStart, kinds, total, paraCount } = index;
  const dur = new Float32Array(total);
  const gap = new Float32Array(total);
  const cum = new Float64Array(total + 1);
  const sent = new Uint8Array(total);
  const chapterStart = new Uint8Array(total + 1);
  for (const c of index.chapters) chapterStart[c.word] = 1;
  const hs = Math.max(s, 0.5);

  for (let p = 0; p < paraCount; p++) {
    const kind = kinds[p] || 'p';
    const a = paraStart[p], b = paraStart[p + 1];
    for (let i = a; i < b; i++) {
      const tok = words[i];
      const L = coreLength(tok);
      let d = 1;
      if (lengthAdapt) {
        if (L > 7) d += Math.min(1, (L - 7) * 0.08);
        else if (L <= 2) d -= 0.12;
      }
      if (/\d/.test(tok)) d += 0.25;
      const tail = tok.replace(CLOSERS, '');
      const sentenceEnd = endsSentence(tail);
      if (/(…|\.\.\.)$/.test(tail)) d += 1.5 * s;
      else if (sentenceEnd) d += 1.0 * s;
      else if (/[;:]$/.test(tail)) d += 0.6 * s;
      else if (/,$/.test(tail)) d += 0.45 * s;
      else if (i + 1 < b && startsWithDash(words[i + 1])) d += 0.35 * s;
      if (kind === 'h') d *= 1.5;
      dur[i] = d;

      if (i === a) sent[i] = 1;
      else if (endsSentence(words[i - 1].replace(CLOSERS, '')) && !startsLower(tok)) sent[i] = 1;
    }
    // пауза после абзаца
    const last = b - 1;
    let g = 0.9 * s;
    if (kind === 'h') g = 1.6 * hs;
    else if (kind === 'v') g = 0.5 * s;
    if (b < total) {
      if (chapterStart[b]) g = 2.2 * hs;
      else if (kind !== 'h' && startsWithDash(words[b])) g += 0.3 * s; // новая реплика диалога
    }
    gap[last] = g;
  }
  let acc = 0;
  for (let i = 0; i < total; i++) { cum[i] = acc; acc += dur[i] + gap[i]; }
  cum[total] = acc;
  return { dur, gap, cum, sent, chapterStart };
}

export function sentenceStart(timing, w) {
  let i = w;
  let guard = 0;
  while (i > 0 && !timing.sent[i] && guard++ < 200) i--;
  return i;
}

export function nextSentence(timing, w, total) {
  let i = w + 1;
  while (i < total && !timing.sent[i]) i++;
  return Math.min(i, total - 1);
}

export function prevSentence(timing, w) {
  const cur = sentenceStart(timing, w);
  if (cur < w) return cur; // сначала к началу текущего
  if (cur === 0) return 0;
  return sentenceStart(timing, cur - 1);
}

/** Слово -> [до якоря, якорная буква, после якоря]. */
export function splitAtAnchor(tok) {
  const n = tok.length;
  let a = 0;
  while (a < n && !LETTER.test(tok[a])) a++;
  if (a >= n) {
    const mid = n >> 1;
    return [tok.slice(0, mid), tok.slice(mid, mid + 1), tok.slice(mid + 1)];
  }
  let b = n - 1;
  while (b > a && !LETTER.test(tok[b])) b--;
  let L = 0;
  for (let i = a; i <= b; i++) if (LETTER.test(tok[i])) L++;
  const off = L <= 1 ? 0 : L <= 5 ? 1 : L <= 9 ? 2 : L <= 13 ? 3 : 4;
  let idx = a, c = 0;
  for (let i = a; i <= b; i++) {
    if (!LETTER.test(tok[i])) continue;
    if (c === off) { idx = i; break; }
    c++;
  }
  let end = idx + 1;
  while (end < n && COMBINING.test(tok[end])) end++;
  return [tok.slice(0, idx), tok.slice(idx, end), tok.slice(end)];
}

/** Нормализация текста абзаца при импорте (влияет на нумерацию слов!). */
export function normalizePara(s) {
  return s
    .replace(/[\u00ad\u200b-\u200d\ufeff]/g, '')
    .replace(/[\s\u00a0\u2000-\u200a\u202f\u205f\u3000]+/g, ' ')
    .trim();
}
