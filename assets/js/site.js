// 全站：移动端导航、入场动效
const bar = document.querySelector(".topbar");
const tg = document.querySelector(".nav-toggle");

function setNav(open) {
  if (!bar || !tg) return;
  bar.classList.toggle("open", open);
  tg.setAttribute("aria-expanded", open ? "true" : "false");
}

if (bar && tg) {
  tg.addEventListener("click", () => setNav(!bar.classList.contains("open")));
  bar.querySelectorAll(".nav a").forEach((a) => a.addEventListener("click", () => setNav(false)));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") setNav(false);
  });
  document.addEventListener("click", (e) => {
    if (!bar.classList.contains("open")) return;
    if (!bar.contains(e.target)) setNav(false);
  });
}

const els = document.querySelectorAll(".reveal");
if ("IntersectionObserver" in window && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const io = new IntersectionObserver(
    (es) =>
      es.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add("in");
          io.unobserve(e.target);
        }
      }),
    { rootMargin: "0px 0px -8% 0px" }
  );
  els.forEach((el) => io.observe(el));
} else els.forEach((el) => el.classList.add("in"));
