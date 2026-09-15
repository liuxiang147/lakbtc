/**
 * 格式化 & 通用 DOM 工具
 */

const UNITS = [
  { v: 1e12, s: 'T' },
  { v: 1e9, s: 'B' },
  { v: 1e6, s: 'M' },
  { v: 1e3, s: 'K' },
];

export function compact(n, digits = 2) {
  if (n == null || Number.isNaN(n)) return '—';
  const abs = Math.abs(n);
  for (const u of UNITS) {
    if (abs >= u.v) return (n / u.v).toFixed(digits).replace(/\.?0+$/, '') + u.s;
  }
  return n.toFixed(digits).replace(/\.?0+$/, '');
}

/** 价格自适应小数位：>=1000 → 2 位；>=1 → 2~4 位；<1 → 最多 8 位有效 */
export function price(n, digits) {
  if (n == null || Number.isNaN(n)) return '—';
  const abs = Math.abs(n);
  if (digits != null) return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  let d = 2;
  if (abs < 1) d = Math.min(8, Math.max(4, Math.ceil(-Math.log10(abs)) + 3));
  else if (abs < 10) d = 4;
  else if (abs < 1000) d = 2;
  return n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function usd(n, digits) {
  if (n == null || Number.isNaN(n)) return '—';
  return '$' + price(n, digits);
}

export function pct(n, digits = 2, sign = true) {
  if (n == null || Number.isNaN(n)) return '—';
  const s = sign && n > 0 ? '+' : '';
  return `${s}${n.toFixed(digits)}%`;
}

export function num(n, digits = 2) {
  if (n == null || Number.isNaN(n)) return '—';
  return n.toFixed(digits);
}

export function timeHM(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function dateMD(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function dateYMD(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dateTime(ts) {
  const d = new Date(ts);
  return `${dateYMD(ts)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function relTime(ts) {
  const diff = Math.max(0, Date.now() - ts) / 1000;
  if (diff < 5) return '刚刚';
  if (diff < 60) return `${Math.floor(diff)} 秒前`;
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  return `${Math.floor(diff / 86400)} 天前`;
}

/** 根据数值返回涨跌语义色 */
export function tone(n) {
  if (n == null || Number.isNaN(n)) return 'flat';
  return n > 0 ? 'up' : n < 0 ? 'down' : 'flat';
}

export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  const list = Array.isArray(children) ? children : [children];
  for (const c of list) {
    if (c == null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function debounce(fn, ms = 200) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function throttle(fn, ms = 100) {
  let last = 0, timer = null, pending = null;
  return (...args) => {
    pending = args;
    const now = Date.now();
    const wait = ms - (now - last);
    if (wait <= 0) {
      last = now;
      fn(...pending);
    } else if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        last = Date.now();
        fn(...pending);
      }, wait);
    }
  };
}

/** 数字滚动动画 */
export function animateNumber(node, from, to, fmt = (v) => v.toFixed(2), ms = 400) {
  const start = performance.now();
  if (from == null || Number.isNaN(from)) { node.textContent = fmt(to); return; }
  function step(now) {
    const p = Math.min(1, (now - start) / ms);
    const eased = 1 - Math.pow(1 - p, 3);
    node.textContent = fmt(from + (to - from) * eased);
    if (p < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

/** CSV 下载 */
export function downloadCSV(filename, rows) {
  const csv = rows.map((r) => r.map((c) => {
    const s = String(c ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\r\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
