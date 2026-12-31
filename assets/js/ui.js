/** 共享 UI：提示、状态灯、导航、骨架屏 */
import { el, relTime } from './core/format.js';

const host = document.createElement('div');
host.className = 'toast-host';
document.addEventListener('DOMContentLoaded', () => document.body.appendChild(host));

export function toast(msg, ms = 3600) {
  const node = el('div', { class: 'toast', html: msg });
  host.appendChild(node);
  setTimeout(() => {
    node.style.transition = 'opacity .3s, transform .3s';
    node.style.opacity = '0';
    node.style.transform = 'translateX(20px)';
    setTimeout(() => node.remove(), 320);
  }, ms);
}

const STATUS_TEXT = {
  idle: '连接中',
  live: '实时',
  polling: '轮询',
  offline: '离线',
};

export function statusChip() {
  const dot = el('span', { class: 'dot' });
  const text = el('span', { text: '连接中' });
  const src = el('span', { class: 'dim', text: '' });
  const chip = el('div', { class: 'status-chip', title: '行情数据源状态' }, [dot, text, src]);
  chip.update = (status, provider, updatedAt) => {
    dot.className = `dot ${status}`;
    text.textContent = STATUS_TEXT[status] || status;
    const parts = [];
    if (provider) parts.push(provider);
    if (updatedAt) parts.push(relTime(updatedAt));
    src.textContent = parts.length ? `· ${parts.join(' · ')}` : '';
    chip.title = `数据源：${provider || '—'}\n状态：${STATUS_TEXT[status] || status}`;
  };
  chip.tickTime = (updatedAt) => {
    if (!updatedAt) return;
    const parts = [src.dataset.p || '', relTime(updatedAt)];
    src.textContent = `· ${parts.filter(Boolean).join(' · ')}`;
  };
  chip.setProvider = (p) => { src.dataset.p = p || ''; };
  return chip;
}

export function bindNav() {
  const path = location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.nav a').forEach((a) => {
    const href = a.getAttribute('href');
    if (href === path || (path === '' && href === 'index.html')) a.classList.add('active');
  });
}

export function skeletonLines(node, n = 5, w = ['60%', '80%', '45%', '70%', '55%']) {
  node.innerHTML = '';
  for (let i = 0; i < n; i++) {
    const line = el('div', { class: 'skeleton sk-line' });
    line.style.width = w[i % w.length];
    node.appendChild(line);
  }
}

export function banner(text, kind = 'warn') {
  return el('div', { class: 'banner', html: `<span>⚠</span><span>${text}</span>` });
}
