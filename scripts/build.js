const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

const copyFile = (rel) => {
  const from = path.join(root, rel);
  if (!fs.existsSync(from)) {
    console.log('[build] missing ' + rel);
    return;
  }
  const to = path.join(dist, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
};

const copyDir = (rel) => {
  const from = path.join(root, rel);
  if (!fs.existsSync(from)) return;
  fs.cpSync(from, path.join(dist, rel), { recursive: true });
};

// Matches the nginx web root at /var/www/lakbtc.com.
// docs/CHANGES-v2.md and _headers stay in the repo and are not deployed.
const rootFiles = [
  'robots.txt',
  'sitemap.xml',
  'favicon.ico',
  'apple-touch-icon.png',
];
rootFiles.forEach(copyFile);

const pages = fs.readdirSync(root)
  .filter((f) => f.endsWith('.html') && fs.statSync(path.join(root, f)).isFile());
pages.forEach((f) => copyFile(f));

copyDir('en');
copyDir('assets');

// Live site data only. Airdrop samples, Beatport dumps, and the Sepolia pool
// export stay in the repo for scripts and are not part of the public site.
copyFile('data/index-latest.json');
copyFile('data/pool-bsc.json');
copyDir('data/snapshot');

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name);
  return e.isDirectory() ? walk(p) : [p];
});

const files = walk(dist);
const total = files.reduce((s, p) => s + fs.statSync(p).size, 0);

const missing = [];
files.filter((p) => p.endsWith('.html')).forEach((pagePath) => {
  const html = fs.readFileSync(pagePath, 'utf8');
  const pageDir = path.dirname(pagePath);
  const refs = [...html.matchAll(/(?:href|src)="([^"#]+)"/g)].map((m) => m[1]);
  refs.forEach((r) => {
    if (/^(https?:|mailto:|data:|javascript:|tel:)/.test(r)) return;
    const clean = r.split('?')[0].split('#')[0];
    if (!clean || clean.startsWith('//')) return;
    const target = clean.startsWith('/')
      ? path.join(dist, clean)
      : path.normalize(path.join(pageDir, clean));
    if (!target.startsWith(dist) || !fs.existsSync(target)) {
      missing.push(path.relative(dist, pagePath) + ' -> ' + r);
    }
  });
});

console.log('pages: ' + files.filter((p) => p.endsWith('.html')).map((p) => path.relative(dist, p)).join(', '));
console.log('files: ' + files.length + ', size: ' + (total / 1024).toFixed(1) + ' KB');
console.log(missing.length ? 'MISSING:\n' + missing.join('\n') : 'links OK');
if (missing.length) process.exitCode = 1;
