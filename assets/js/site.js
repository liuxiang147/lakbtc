// 全站：移动端导航、入场动效
const bar = document.querySelector('.topbar');
const tg = document.querySelector('.nav-toggle');
if (bar && tg) tg.addEventListener('click', () => { const o = bar.classList.toggle('open'); tg.setAttribute('aria-expanded', o); });
const els = document.querySelectorAll('.reveal');
if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
  els.forEach((el) => io.observe(el));
} else els.forEach((el) => el.classList.add('in'));
