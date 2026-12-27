// Сборка: src -> dist (для устройств) и dist-preview (предпросмотр без постоянного хранилища).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const src = path.join(root, 'src');
const APP_VERSION = '0.1.0';

function sampleFb2() {
  const chapters = JSON.parse(fs.readFileSync(path.join(here, 'sample-chapters.json'), 'utf8'));
  const x = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const body = chapters.map((c) => `<section><title><p>${x(c.title)}</p></title>${c.paras.map((p) => `<p>${x(p)}</p>`).join('')}</section>`).join('');
  return `<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><genre>prose_classic</genre><author><first-name>Антон</first-name><last-name>Чехов</last-name></author><book-title>Дама с собачкой</book-title><lang>ru</lang></title-info></description><body>${body}</body></FictionBook>`;
}

function walk(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p, base) : [path.relative(base, p).split(path.sep).join('/')];
  });
}

async function build(outName, preview) {
  const out = path.join(root, outName);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const common = {
    bundle: true, minify: true, format: 'iife', target: ['safari15', 'chrome100'], charset: 'utf8',
    nodePaths: [path.join(here, 'node_modules')], legalComments: 'none', logLevel: 'warning',
  };
  await esbuild.build({
    ...common,
    entryPoints: [path.join(src, 'js/main.js')],
    outfile: path.join(out, 'app.js'),
    define: { __PREVIEW__: String(preview), __VERSION__: JSON.stringify(APP_VERSION) },
    plugins: preview ? [{
      name: 'memory-driver',
      setup(b) { b.onResolve({ filter: /\/driver\.js$/ }, () => ({ path: path.join(src, 'js/driver-memory.js') })); },
    }] : [],
  });
  await esbuild.build({ ...common, entryPoints: [path.join(src, 'js/scan-entry.js')], outfile: path.join(out, 'scan.js') });
  fs.writeFileSync(path.join(out, 'sample.js'), `window.__chtecSample=${JSON.stringify(sampleFb2())};\n`);
  for (const dir of ['css', 'fonts', 'icons']) {
    if (fs.existsSync(path.join(src, dir))) fs.cpSync(path.join(src, dir), path.join(out, dir), { recursive: true });
  }
  if (preview) {
    // В предпросмотре страница открывается во фрейме без своего origin, и шрифты отдельными
    // файлами могут не загрузиться — вшиваем их прямо в CSS.
    const cssFile = path.join(out, 'css/fonts.css');
    const css = fs.readFileSync(cssFile, 'utf8').replace(/url\((['"]?)\.\.\/fonts\/([\w.-]+)\1\)/g, (_, q, name) =>
      `url(data:font/woff2;base64,${fs.readFileSync(path.join(src, 'fonts', name)).toString('base64')})`);
    fs.writeFileSync(cssFile, css);
    fs.rmSync(path.join(out, 'fonts'), { recursive: true, force: true });
  }
  let html = fs.readFileSync(path.join(src, 'index.html'), 'utf8');
  if (preview) html = html.replace(/\s*<link rel="manifest"[^>]*>/, '').replace(/\s*<link rel="preload"[^>]*>/g, '');
  fs.writeFileSync(path.join(out, 'index.html'), html);
  if (!preview) {
    fs.copyFileSync(path.join(src, 'manifest.webmanifest'), path.join(out, 'manifest.webmanifest'));
    fs.writeFileSync(path.join(out, '.nojekyll'), '');
    const files = walk(out).filter((f) => !f.startsWith('.')).sort();
    const hash = crypto.createHash('sha256');
    for (const f of files) hash.update(f).update(fs.readFileSync(path.join(out, f)));
    const version = `${APP_VERSION}-${hash.digest('hex').slice(0, 10)}`;
    const assets = ['./', ...files.map((f) => './' + f)];
    const sw = fs.readFileSync(path.join(src, 'sw.js'), 'utf8')
      .replace("'__VERSION__'", JSON.stringify(version))
      .replace('__ASSETS__', JSON.stringify(assets));
    fs.writeFileSync(path.join(out, 'sw.js'), sw);
    console.log(`${outName}: ${files.length} файлов, версия ${version}`);
  } else {
    const js = fs.readFileSync(path.join(out, 'app.js'), 'utf8');
    for (const banned of ['indexedDB', 'localStorage', 'sessionStorage', 'serviceWorker']) {
      if (js.includes(banned)) throw new Error(`В сборке предпросмотра осталось обращение к ${banned}`);
    }
    console.log(`${outName}: готово`);
  }
  const size = (f) => (fs.statSync(path.join(out, f)).size / 1024).toFixed(0) + ' КБ';
  console.log(`  app.js ${size('app.js')}, scan.js ${size('scan.js')}, sample.js ${size('sample.js')}`);
}

await build('dist', false);
await build('dist-preview', true);
