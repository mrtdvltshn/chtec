// Импорт книг: TXT, FB2 (в т.ч. .fb2.zip) и EPUB -> { paras, kinds, chapters }.
// Разбор детерминированный: один и тот же файл даёт одинаковую нумерацию слов на любом устройстве.
import { unzipSync } from 'fflate';
import { bookIdFromBytes } from './hash.js';
import { normalizePara, buildIndex, computeTiming, TOKENIZER_VERSION } from './text.js';

export class ImportError extends Error {}

class Builder {
  constructor() { this.paras = []; this.kinds = []; this.chapters = []; this.pending = null; }
  /** kind: p — абзац, h — заголовок, v — строка стихов */
  push(text, kind = 'p') {
    const t = normalizePara(text || '');
    if (!t) return -1;
    const idx = this.paras.length;
    this.paras.push(t);
    this.kinds.push(kind);
    if (this.pending !== null) { this.chapters.push({ title: this.pending, para: idx }); this.pending = null; }
    return idx;
  }
  chapterAtNext(title) { this.pending = normalizePara(title || '').slice(0, 140) || 'Без названия'; }
  heading(text) {
    const t = normalizePara(text || '');
    if (!t) return;
    this.pending = null;
    const idx = this.push(t, 'h');
    if (idx >= 0) this.chapters.push({ title: t.slice(0, 140), para: idx });
  }
  content() { return { v: TOKENIZER_VERSION, paras: this.paras, kinds: this.kinds.join(''), chapters: this.chapters }; }
}

// ---------- кодировки
function sniffXmlEncoding(bytes) {
  const head = String.fromCharCode(...bytes.subarray(0, 200));
  const m = head.match(/encoding=["']([\w-]+)["']/i);
  return m ? m[1].toLowerCase() : 'utf-8';
}

function decode(bytes, label) {
  try { return new TextDecoder(label).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

function decodeText(bytes) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* не UTF-8 */ }
  const sample = bytes.subarray(0, 60000);
  let best = '', bestScore = -Infinity;
  for (const label of ['windows-1251', 'koi8-r', 'ibm866']) {
    let s;
    try { s = new TextDecoder(label).decode(sample); } catch { continue; }
    const lower = (s.match(/[а-яё]/g) || []).length;
    const camel = (s.match(/[а-яё][А-ЯЁ]/g) || []).length;
    const junk = (s.match(/[\u2500-\u259f\u0080-\u00bf]/g) || []).length;
    const score = lower - camel * 3 - junk * 2;
    if (score > bestScore) { bestScore = score; best = label; }
  }
  return new TextDecoder(best || 'windows-1251').decode(bytes);
}

// ---------- TXT
const TXT_HEADING = /^(глава|часть|книга|том|пролог|эпилог|предисловие|послесловие|chapter|part|prologue|epilogue)(\s|$|[.:])/i;
const TXT_NUMERAL = /^([IVXLC]{1,7}|\d{1,3})\.?$/;

function parseTxt(bytes, fileName) {
  const text = decodeText(bytes);
  const lines = text.split(/\r\n?|\n/);
  let nonEmpty = 0, wrapped = 0, maxLen = 0;
  for (const l of lines) {
    const n = l.trim().length;
    if (!n) continue;
    nonEmpty++;
    if (n >= 45 && n <= 100) wrapped++;
    if (n > maxLen) maxLen = n;
  }
  const hardWrapped = nonEmpty > 20 && wrapped / nonEmpty > 0.55 && maxLen < 220;
  const b = new Builder();
  const emit = (t) => {
    const s = normalizePara(t);
    if (!s) return;
    if (s.length < 90 && (TXT_HEADING.test(s) || TXT_NUMERAL.test(s))) b.heading(s);
    else b.push(s, 'p');
  };
  if (hardWrapped) {
    let buf = '';
    for (const l of lines) {
      if (!l.trim()) { emit(buf); buf = ''; continue; }
      if (/^(\s{2,}|\t)/.test(l) && buf) { emit(buf); buf = ''; }
      buf += (buf ? ' ' : '') + l.trim();
    }
    emit(buf);
  } else {
    for (const l of lines) emit(l);
  }
  return { title: fileName.replace(/\.[^.]+$/, ''), author: '', format: 'txt', builder: b };
}

// ---------- FB2
const textOf = (el) => (el ? el.textContent : '');

function parseXml(str) {
  const doc = new DOMParser().parseFromString(str, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) return null;
  return doc;
}

function parseFb2(bytes, fileName) {
  const str = decode(bytes, sniffXmlEncoding(bytes));
  let doc = parseXml(str);
  if (!doc) {
    // повреждённый XML: разбираем терпимым HTML-парсером
    const patched = str
      .replace(/<\?xml[^>]*\?>/, '')
      .replace(/<(\/?)title(\s[^>]*)?>/gi, '<$1fb-title>')
      .replace(/<(\/?)body(\s[^>]*)?>/gi, '<$1fb-body$2>')
      .replace(/<empty-line\s*\/>/gi, '')
      .replace(/<image[^>]*\/?>/gi, '');
    doc = new DOMParser().parseFromString(patched, 'text/html');
  }
  const name = (el) => el.localName.toLowerCase().replace(/^fb-/, '');
  const all = (root, tag) => [...root.getElementsByTagName('*')].filter((e) => name(e) === tag);
  const first = (root, tag) => all(root, tag)[0];

  const info = first(doc, 'title-info') || doc.documentElement;
  const title = normalizePara(textOf(first(info, 'book-title'))) || fileName.replace(/(\.fb2)?(\.zip)?$/i, '');
  const authorEl = first(info, 'author');
  const author = authorEl
    ? normalizePara(['first-name', 'middle-name', 'last-name'].map((t) => textOf(first(authorEl, t))).join(' '))
      || normalizePara(textOf(first(authorEl, 'nickname')))
    : '';

  let cover = null;
  const cp = first(info, 'coverpage');
  const img = cp && first(cp, 'image');
  if (img) {
    const href = [...img.attributes].find((a) => /href$/i.test(a.name))?.value || '';
    const bin = all(doc, 'binary').find((e) => e.getAttribute('id') === href.replace(/^#/, ''));
    if (bin) {
      try {
        const raw = atob(textOf(bin).replace(/\s+/g, ''));
        const u8 = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) u8[i] = raw.charCodeAt(i);
        cover = new Blob([u8], { type: bin.getAttribute('content-type') || 'image/jpeg' });
      } catch { /* обложка необязательна */ }
    }
  }

  const b = new Builder();
  const paraText = (el) => {
    const clone = el.cloneNode(true);
    for (const a of [...clone.getElementsByTagName('*')]) {
      const n = name(a);
      if ((n === 'a' && a.getAttribute('type') === 'note') || n === 'sup') a.remove();
    }
    return clone.textContent;
  };
  const walk = (el) => {
    for (const ch of el.children) {
      switch (name(ch)) {
        case 'title': {
          const ps = [...ch.children].filter((c) => name(c) === 'p');
          b.heading(ps.length ? ps.map(paraText).join(' ') : paraText(ch));
          break;
        }
        case 'p': case 'subtitle': case 'text-author': case 'td': case 'th':
          b.push(paraText(ch), 'p');
          break;
        case 'v':
          b.push(paraText(ch), 'v');
          break;
        case 'empty-line': case 'image': case 'binary': case 'description':
          break;
        default:
          walk(ch);
      }
    }
  };
  const bodies = all(doc, 'body').filter((e) => !/^(notes|comments|footnotes)$/i.test(e.getAttribute('name') || ''));
  if (!bodies.length) throw new ImportError('В файле FB2 не найден текст книги.');
  for (const body of bodies) walk(body);
  return { title, author, format: 'fb2', builder: b, cover };
}

// ---------- EPUB
const BLOCK = new Set(['p', 'div', 'li', 'blockquote', 'section', 'article', 'pre', 'dt', 'dd', 'tr', 'td', 'th', 'table',
  'figure', 'figcaption', 'header', 'footer', 'aside', 'ul', 'ol', 'dl', 'body', 'main', 'hr', 'center', 'address']);
const SKIP = new Set(['script', 'style', 'head', 'svg', 'img', 'nav', 'sup', 'audio', 'video', 'iframe', 'object', 'math', 'title']);
const HEADING = /^h[1-6]$/;

const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');
function resolvePath(base, href) {
  let path = href.split('#')[0];
  try { path = decodeURIComponent(path); } catch { /* оставляем как есть */ }
  const parts = (path.startsWith('/') ? path.slice(1) : base + path).split('/');
  const out = [];
  for (const part of parts) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return out.join('/');
}

function parseEpub(zip, fileName, loadBinary) {
  const read = (path) => zip[path] || zip[Object.keys(zip).find((k) => k.toLowerCase() === path.toLowerCase())];
  const xml = (path) => {
    const bytes = read(path);
    if (!bytes) return null;
    const str = decode(bytes, sniffXmlEncoding(bytes));
    return parseXml(str) || new DOMParser().parseFromString(str, 'text/html');
  };
  const container = xml('META-INF/container.xml');
  const opfPath = container?.getElementsByTagName('rootfile')[0]?.getAttribute('full-path');
  const opf = opfPath && xml(opfPath);
  if (!opf) throw new ImportError('Файл EPUB повреждён: не найдено описание книги.');
  const base = dirOf(opfPath);
  const byLocal = (root, tag) => [...root.getElementsByTagName('*')].filter((e) => e.localName === tag);

  const title = normalizePara(textOf(byLocal(opf, 'title')[0])) || fileName.replace(/\.epub$/i, '');
  const author = normalizePara(textOf(byLocal(opf, 'creator')[0]));

  const manifest = new Map();
  for (const it of byLocal(opf, 'item')) {
    manifest.set(it.getAttribute('id'), {
      path: resolvePath(base, it.getAttribute('href') || ''),
      type: it.getAttribute('media-type') || '',
      props: it.getAttribute('properties') || '',
    });
  }
  const spine = byLocal(opf, 'itemref')
    .filter((r) => r.getAttribute('linear') !== 'no')
    .map((r) => manifest.get(r.getAttribute('idref')))
    .filter((it) => it && /html|xml/.test(it.type || 'html'));
  if (!spine.length) throw new ImportError('В файле EPUB не найден текст книги.');

  // оглавление: EPUB3 nav или EPUB2 NCX
  const toc = new Map(); // 'path' или 'path#id' -> заголовок
  const addToc = (basePath, href, label) => {
    if (!href || !label) return;
    const path = resolvePath(basePath, href);
    const frag = href.includes('#') ? href.split('#')[1] : '';
    const key = frag ? `${path}#${frag}` : path;
    if (!toc.has(key)) toc.set(key, normalizePara(label));
  };
  const navItem = [...manifest.values()].find((it) => /\bnav\b/.test(it.props));
  const ncxItem = [...manifest.values()].find((it) => it.type === 'application/x-dtbncx+xml');
  if (navItem) {
    const nav = xml(navItem.path);
    const navEl = nav && (byLocal(nav, 'nav').find((n) => /toc/.test([...n.attributes].map((a) => a.value).join(' '))) || byLocal(nav, 'nav')[0]);
    if (navEl) for (const a of byLocal(navEl, 'a')) addToc(dirOf(navItem.path), a.getAttribute('href'), textOf(a));
  }
  if (!toc.size && ncxItem) {
    const ncx = xml(ncxItem.path);
    if (ncx) {
      for (const np of byLocal(ncx, 'navPoint')) {
        const label = textOf(byLocal(np, 'text')[0]);
        const src = byLocal(np, 'content')[0]?.getAttribute('src');
        addToc(dirOf(ncxItem.path), src, label);
      }
    }
  }

  const b = new Builder();
  const headingChapters = [];
  for (const item of spine) {
    const bytes = read(item.path);
    if (!bytes) continue;
    const str = decode(bytes, sniffXmlEncoding(bytes));
    let doc = new DOMParser().parseFromString(str, 'application/xhtml+xml');
    if (doc.getElementsByTagName('parsererror').length) doc = new DOMParser().parseFromString(str, 'text/html');
    const body = doc.getElementsByTagName('body')[0] || doc.documentElement;
    if (toc.has(item.path)) b.chapterAtNext(toc.get(item.path));
    let buf = '';
    const flush = () => { if (buf.trim()) b.push(buf, 'p'); buf = ''; };
    const walk = (el) => {
      for (const node of el.childNodes) {
        if (node.nodeType === 3) { buf += node.nodeValue; continue; }
        if (node.nodeType !== 1) continue;
        const tag = node.localName.toLowerCase();
        if (SKIP.has(tag)) continue;
        const id = node.getAttribute('id') || node.getAttribute('name');
        if (id && toc.has(`${item.path}#${id}`)) { flush(); b.chapterAtNext(toc.get(`${item.path}#${id}`)); }
        if (tag === 'br') { flush(); continue; }
        if (HEADING.test(tag)) {
          flush();
          const t = normalizePara(node.textContent);
          if (t) {
            const idx = b.push(t, 'h');
            if (tag <= 'h3') headingChapters.push({ title: t.slice(0, 140), para: idx });
          }
          continue;
        }
        if (BLOCK.has(tag)) { flush(); walk(node); flush(); } else walk(node);
      }
    };
    walk(body);
    flush();
    b.pending = null;
  }
  if (b.chapters.length < 2 && headingChapters.length >= 2) b.chapters = headingChapters;

  let cover = null;
  const coverId = byLocal(opf, 'meta').find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content');
  const coverItem = [...manifest.values()].find((it) => /cover-image/.test(it.props)) || (coverId && manifest.get(coverId));
  if (coverItem && /^image\//.test(coverItem.type)) {
    const data = loadBinary(coverItem.path);
    if (data) cover = new Blob([data], { type: coverItem.type });
  }
  return { title, author, format: 'epub', builder: b, cover };
}

// ---------- обложка: уменьшаем до миниатюры
async function coverThumb(blob) {
  if (!blob) return '';
  try {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const scale = Math.min(1, 360 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * scale));
    c.height = Math.max(1, Math.round(img.naturalHeight * scale));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    return c.toDataURL('image/jpeg', 0.82);
  } catch {
    return '';
  }
}

const isZip = (b) => b[0] === 0x50 && b[1] === 0x4b;
const isPdf = (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

/** bytes: ArrayBuffer файла. Возвращает { meta, content } или бросает ImportError с понятным текстом. */
export async function importBytes(buf, fileName) {
  const bytes = new Uint8Array(buf);
  if (!bytes.length) throw new ImportError('Файл пустой.');
  const id = await bookIdFromBytes(buf);
  const lower = fileName.toLowerCase();
  let parsed;
  if (isPdf(bytes)) {
    throw new ImportError('PDF пока не поддерживается. Подойдут FB2, EPUB или TXT.');
  } else if (isZip(bytes)) {
    let zip;
    try {
      zip = unzipSync(bytes, { filter: (f) => /\.(x?html?|opf|ncx|xml|fb2)$/i.test(f.name) || /(^|\/)mimetype$/.test(f.name) });
    } catch {
      throw new ImportError('Не получилось распаковать файл. Возможно, он повреждён.');
    }
    const loadBinary = (path) => {
      try {
        const one = unzipSync(bytes, { filter: (f) => f.name === path && f.originalSize < 8e6 });
        return one[path] || null;
      } catch { return null; }
    };
    const fb2Name = Object.keys(zip).find((k) => /\.fb2$/i.test(k));
    if (Object.keys(zip).some((k) => /container\.xml$/i.test(k))) parsed = parseEpub(zip, fileName, loadBinary);
    else if (fb2Name) parsed = parseFb2(zip[fb2Name], fb2Name.split('/').pop());
    else throw new ImportError('В архиве нет книги в формате FB2 или EPUB.');
  } else {
    const head = decode(bytes.subarray(0, 600), 'windows-1251');
    if (/<FictionBook/i.test(head) || lower.endsWith('.fb2')) parsed = parseFb2(bytes, fileName);
    else if (/\.(docx?|rtf|mobi|azw3?|djvu)$/.test(lower)) throw new ImportError('Этот формат пока не поддерживается. Подойдут FB2, EPUB или TXT.');
    else parsed = parseTxt(bytes, fileName);
  }
  const content = parsed.builder.content();
  const index = buildIndex(content);
  if (index.total < 1) throw new ImportError('В файле не нашлось текста.');
  const timing = computeTiming(index, { pauseScale: 1, lengthAdapt: true });
  const meta = {
    id,
    title: parsed.title || fileName,
    author: parsed.author || '',
    format: parsed.format,
    fileName,
    size: bytes.length,
    words: index.total,
    chapterCount: index.chapters.length,
    units: timing.cum[index.total],
    cover: await coverThumb(parsed.cover),
    addedAt: Date.now(),
    progress: null,
    snap: null,
    bookmarks: [],
  };
  return { meta, content };
}
