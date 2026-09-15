const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');

try {
  fs.rmSync(dist, { recursive: true, force: true });
} catch (e) {
  console.log('[build] 无法清空旧 dist，改为覆盖式复制：' + e.message);
}
fs.mkdirSync(dist, { recursive: true });

const copyDir = (rel) => {
  const from = path.join(root, rel);
  if (!fs.existsSync(from)) return;
  fs.cpSync(from, path.join(dist, rel), { recursive: true });
};

const pages = fs.readdirSync(root)
  .filter((f) => f.endsWith('.html') && fs.statSync(path.join(root, f)).isFile());

pages.forEach((f) => fs.copyFileSync(path.join(root, f), path.join(dist, f)));
['assets', 'data'].forEach(copyDir);

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name);
  return e.isDirectory() ? walk(p) : [p];
});

const files = walk(dist);
const total = files.reduce((s, p) => s + fs.statSync(p).size, 0);

const missing = [];
pages.forEach((page) => {
  const html = fs.readFileSync(path.join(dist, page), 'utf8');
  const refs = [...html.matchAll(/(?:href|src)="([^"#:]+)"/g)].map((m) => m[1]);
  refs.forEach((r) => {
    if (/^(https?:|mailto:|data:|javascript:)/.test(r)) return;
    const clean = r.split('?')[0];
    if (!fs.existsSync(path.join(dist, page === 'index.html' ? clean : clean.replace(/^\.\//, '')))) {
      missing.push(page + ' -> ' + r);
    }
  });
});

console.log('pages: ' + pages.join(', '));
console.log('files: ' + files.length + ', size: ' + (total / 1024).toFixed(1) + ' KB');
console.log(missing.length ? 'MISSING:\n' + missing.join('\n') : 'links OK');
