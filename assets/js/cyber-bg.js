/**
 * 赛博朋克粒子网络背景
 *
 * 效果：缓慢漂浮的节点 + 近距离自动连线，形成一张持续演化的网络图 ——
 *       既是视觉风格，也呼应「去中心化 / 节点互联」的主题。
 *
 * 说明：
 *   - 纯 canvas 绘制，无任何第三方依赖
 *   - 节点数量按视口面积自适应，上限 110 个，避免低端设备掉帧
 *   - 尊重系统的「减少动态效果」偏好（prefers-reduced-motion）：开启时只静态绘制一帧
 *   - 页面不可见时自动暂停，不占用 CPU
 */
(function () {
  var canvas = document.getElementById('cyber-bg');
  if (!canvas || !canvas.getContext) return;

  var ctx = canvas.getContext('2d');
  var w = 0, h = 0, dpr = 1;
  var nodes = [];
  var rafId = null;
  var running = false;

  var CFG = {
    density: 13000, // 每个节点平均占据的像素面积
    maxNodes: 110,
    minNodes: 26,
    speed: 0.24, // 基础漂移速度
    linkDist: 132, // 连线距离阈值
    dotMin: 1.0,
    dotMax: 2.3,
    magentaRatio: 0.22, // 品红节点占比
  };

  var CYAN = '0,229,255';
  var MAGENTA = '255,45,149';

  function build() {
    var target = Math.round((w * h) / CFG.density);
    target = Math.max(CFG.minNodes, Math.min(CFG.maxNodes, target));
    nodes = [];
    for (var i = 0; i < target; i++) {
      nodes.push({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * CFG.speed * 2,
        vy: (Math.random() - 0.5) * CFG.speed * 2,
        r: CFG.dotMin + Math.random() * (CFG.dotMax - CFG.dotMin),
        magenta: Math.random() < CFG.magentaRatio,
      });
    }
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = canvas.clientWidth || window.innerWidth;
    h = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    build();
  }

  function drawLinks() {
    for (var i = 0; i < nodes.length; i++) {
      var a = nodes[i];
      for (var j = i + 1; j < nodes.length; j++) {
        var b = nodes[j];
        var dx = a.x - b.x;
        var dy = a.y - b.y;
        var d2 = dx * dx + dy * dy;
        if (d2 > CFG.linkDist * CFG.linkDist) continue;

        var t = 1 - Math.sqrt(d2) / CFG.linkDist;
        // 两端节点中若有品红，线条偏品红
        var rgb = (a.magenta || b.magenta) ? MAGENTA : CYAN;
        ctx.strokeStyle = 'rgba(' + rgb + ',' + (t * 0.30).toFixed(3) + ')';
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
  }

  function drawNodes() {
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      var rgb = n.magenta ? MAGENTA : CYAN;

      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(' + rgb + ',0.9)';
      ctx.shadowBlur = 10;
      ctx.shadowColor = 'rgba(' + rgb + ',0.75)';
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }

  function move() {
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      n.x += n.vx;
      n.y += n.vy;
      // 越界回绕（留出边距，避免边缘突然消失）
      if (n.x < -30) n.x = w + 30;
      else if (n.x > w + 30) n.x = -30;
      if (n.y < -30) n.y = h + 30;
      else if (n.y > h + 30) n.y = -30;
    }
  }

  function frame() {
    ctx.clearRect(0, 0, w, h);
    move();
    drawLinks();
    drawNodes();
    rafId = requestAnimationFrame(frame);
  }

  function start() {
    if (running) return;
    running = true;
    frame();
  }

  function stop() {
    if (!running) return;
    running = false;
    if (rafId !== null) cancelAnimationFrame(rafId);
    rafId = null;
  }

  var reduceMotion =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  resize();

  if (reduceMotion) {
    // 只画一帧静态网络
    ctx.clearRect(0, 0, w, h);
    drawLinks();
    drawNodes();
  } else {
    start();
    // 页面切到后台时暂停，省电
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) stop();
      else start();
    });
  }

  var rt = null;
  window.addEventListener('resize', function () {
    if (rt) clearTimeout(rt);
    rt = setTimeout(function () {
      resize();
      if (reduceMotion) {
        ctx.clearRect(0, 0, w, h);
        drawLinks();
        drawNodes();
      }
    }, 160);
  });
})();
