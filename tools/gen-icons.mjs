import fs from 'node:fs';
const names = ['play','pause','chevron-left','chevron-right','settings','list','bookmark','bookmark-plus','qr-code','scan-line','x','plus','minus','trash-2','rewind','fast-forward','skip-back','skip-forward','text','chart-no-axes-column','ellipsis','timer','camera','check','undo-2','share','square-plus','info','book-open','file-plus'];
const out = {};
for (const n of names) {
  const svg = fs.readFileSync(new URL(`./node_modules/lucide-static/icons/${n}.svg`, import.meta.url), 'utf8');
  out[n] = svg.replace(/<!--.*?-->/gs, '').replace(/<svg[^>]*>/s, '').replace('</svg>', '').replace(/\s*\n\s*/g, '').trim();
}
fs.writeFileSync(new URL('../src/js/icons.js', import.meta.url),
  `// Сгенерировано tools/gen-icons.mjs из lucide-static (ISC).\nexport const ICONS = ${JSON.stringify(out, null, 1)};\n`);
console.log(Object.keys(out).length, 'icons');
