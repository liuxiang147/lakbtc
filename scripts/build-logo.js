/**
 * 生成 LAK 代币标识 —— 「白银底 + 黄金徽章」
 *
 * 用法：node scripts/build-logo.js
 * 输出：assets/img/lak-logo.svg
 *
 * ── 为什么用生成器而不是手写 SVG ─────────────────────────────────────
 * 阴阳鱼的 S 曲线、六芒星的三个方向网格、环字逐字定位的角度 ——
 * 手写必然算错，而且改一个参数就要重算全部。生成器让这些都变成一行常量。
 * （第一版就靠它把"金盘盖住银底"的图序错误几行修好。）
 *
 * ── 🔴 图层顺序（踩过坑，别乱动）─────────────────────────────────────
 *   ① 金盘底    rimBase —— 整块 r=Outer 的金色圆盘
 *   ② 银底      field   —— r=Field 的银色圆盘，**必须画在金盘之上**，
 *                          它盖住的中间部分才是"银面"，露出的外圈才是"金边"
 *   ③ 网格      grid
 *   ④ 金边细节  rimTop  —— 分隔环 / 内细金环 / 珠点环
 *   ⑤ 环字 + 太极
 *   ⑥ 中央徽章
 * ⚠️ 第一版把 rimBase 与 rimTop 合成一个 <g> 画在 field 之后，
 *    结果金盘把银底整块盖住，整枚币变成纯金、网格与环字全被压没。
 *
 * ── 设计构成（用户 2026-09-17 指定）──────────────────────────────────
 *   背景      白银质感（径向渐变 + 车削同心圈 + 细颗粒）
 *   外圈      黄金圆章边 + 内细金环 + 珠点环
 *   环字      顶部 LAK、底部 LAKBTC.COM（逐字按角度定位）
 *   星星位    换成黑白阴阳太极（带金环描边以融入整体）
 *   底纹      六芒星 + 三向三角网格
 *   中心      黄金三角 + 权势之眼（矢量金/铜雕刻质感，不用照片位图）
 *
 * ── ⚠️ 符号风险（写在这里是为了将来有人问"为什么是这些图案"时有答案）──
 * 「权势之眼」在公众认知里绑定共济会 / 光明会 / 幕后精英阴谋论；
 * 「眼 + 六芒星」同时出现时，指向更具体的那个叙事，容易被读成冒犯。
 * 本项目对外主打合规与透明、要过法律意见书与 CEX 尽调 ——
 * **符号选择与这些话术之间存在张力**。此为用户知情后的决定，此处如实留痕。
 *
 * 📌 另需记住：**加阴阳太极并不会"中和"或"封印"这个读法**。对看符号的人而言，
 *    眼 + 六芒星 + 太极 + 金银币 = 更浓的神秘学拼贴，不是更淡。
 *    若被问到为什么用这些图案，「喜欢这种古币/神秘学美学」是可以的答案；
 *    「用太极把眼睛封印住」不是 —— 那等于承认有意遮蔽，比图案本身更伤。
 *
 * ── 输出特点 ─────────────────────────────────────────────────────────
 * **不含任何内嵌位图**（旧版 67.6 KB 里有 45.6 KB 是一张 JPEG）。
 */
console.error(
  "retired: the official LAK logo is assets/img/lak-logo.svg (same mark as assets/brand/ and listing-assets/). This generator draws the old eye mark and must not be run."
);
process.exit(1);

const fs = require("fs");
const path = require("path");

/* ============================ 可调参数 ============================ */

const CONFIG = {
  size: 512,

  // 半径（从外到内）
  rOuter: 248, // 金边外沿（留 8px 外边距，避免边缘被裁）
  rField: 234, // 金盘被银底覆盖的半径 → 留出的外圈即金边宽度
  rRingInner: 231, // 内细金环
  rDots: 224, // 珠点环
  rText: 209, // 环字 / 太极 基线
  rGrid: 186, // 六芒星外接圆

  /**
   * 银色底径向渐变。⚠️ r 必须是 50%（= 正好铺满 rField 的圆）。
   * 分段用意：
   *   中心偏暗   → 中央金色徽章才能跳出来
   *   70% 亮带   → 打磨过的银面高光
   *   84~94% 压暗 → 环字与太极所在的环带，金/黑字才可读
   *   100% 回亮  → 与金边交界处的倒角高光
   */
  silver: [
    ["0%", "#767f8c"],
    ["38%", "#c2cbd6"],
    ["68%", "#e7edf4"],
    ["78%", "#b3bdc9"],
    ["84%", "#7d8795"],
    ["94%", "#6b7583"],
    ["100%", "#cdd5de"],
  ],

  // 黄金
  goldLight: "#fff4c2",
  gold: "#f0c74a",
  goldMid: "#d9a72c",
  goldDeep: "#8a6811",
  goldShade: "#5c460a",

  // 环字：用「亮金实色 + 深金描边」而不是渐变。
  // ⚠️ 渐变在逐字旋转的 <text> 上，每个字都会各自取一遍色域，
  //    绕到下半圈就会落到暗端而"消失"。实色不受角度影响。
  textFill: "#ffe27a",
  textStroke: "#5c460a",

  yinRing: "#d9a72c",
  yinRadius: 13,
  ink: "#0d1420",

  // 网格：银底上金线对比太低，改用深铜色才看得见
  gridColor: "#7a5b12",
  gridOpacity: 0.34,
  hexColor: "#a37c17",
  hexOpacity: 0.55,

  topText: "LAK",
  /**
   * 环字字体：往"古老"走。
   * Trajan / Cinzel 是罗马碑刻体（最贴合古币），但都不随系统预装 ——
   * 故后面接一串**古典衬线**做退路，最后落到通用 serif，任何环境都不会掉字。
   * ⚠️ 环字仍依赖系统字体渲染。若要彻底摆脱字体依赖，需把字形转成矢量路径。
   */
  fontStack:
    "'Trajan Pro', Cinzel, Garamond, 'Baskerville Old Face', 'Palatino Linotype', 'Book Antiqua', 'Times New Roman', Georgia, serif",

  /** 环字绕满一圈：LAK 与太极交替，共 2×ringPairs 个。取 10 → 正上、正下各落一个 LAK，左右对称 */
  ringPairs: 10,
  ringStartDeg: -90, // 第 0 个（LAK）落在正上方
  /** 碑刻大写字母的间距要松，紧了就不"古" */
  letterSpacing: 1.6,

  /** 环字"刻进金属"的暗部（光从左上来，故阴影压在左上角） */
  inciseColor: "#3a2a06",

  gridSpacing: 26,
  gridAngles: [0, 60, 120],
};

const S = CONFIG.size;
const C = S / 2;

/* ============================ 工具 ============================ */

const rad = (deg) => (deg * Math.PI) / 180;
/** ⚠️ 角度以「0°=右、90°=下」计，与 SVG 的 y 轴向下一致 */
const pt = (r, deg) => [C + r * Math.cos(rad(deg)), C + r * Math.sin(rad(deg))];
const n = (v) => (Math.round(v * 1000) / 1000).toString();

/** 环字旋转角：让每个字的"上"指向圆心 —— 下半圈自然倒置，与真硬币一致 */
const rotAt = (deg) => n(deg + 90);

/** 等边三角形路径（外接圆半径 r，rotDeg 为顶点角度） */
function triPath(r, rotDeg) {
  const a = [rotDeg, rotDeg + 120, rotDeg + 240].map((d) => pt(r, d));
  return `M ${n(a[0][0])} ${n(a[0][1])} L ${n(a[1][0])} ${n(a[1][1])} L ${n(a[2][0])} ${n(a[2][1])} Z`;
}

/** 黑白阴阳太极：用 5 个基础图元拼，比写一条 S 路径好验证得多 */
function yinYang(cx, cy, r) {
  const h = r / 2;
  return `    <g transform="translate(${n(cx)} ${n(cy)})">
      <circle r="${n(r)}" fill="#ffffff"/>
      <path d="M 0 ${n(-r)} A ${n(r)} ${n(r)} 0 0 1 0 ${n(r)} Z" fill="${CONFIG.ink}"/>
      <circle cy="${n(h)}" r="${n(h)}" fill="${CONFIG.ink}"/>
      <circle cy="${n(-h)}" r="${n(h)}" fill="#ffffff"/>
      <circle cy="${n(-h)}" r="${n(h / 3)}" fill="${CONFIG.ink}"/>
      <circle cy="${n(h)}" r="${n(h / 3)}" fill="#ffffff"/>
      <circle r="${n(r)}" fill="none" stroke="${CONFIG.yinRing}" stroke-width="${n(r * 0.15)}"/>
    </g>`;
}

/**
 * 环字：实色 + 描边 + 刻痕暗影。
 * - paint-order="stroke" 让描边画在填充**之下**，字才不会被描边吃掉
 * - 再叠一层偏左上的暗影（filter=incise），做出"字是刻进金属里"的古币观感
 * - letter-spacing 要放宽：碑刻大写字母挤在一起就不"古"了
 */
function label(ch, r, deg, size, weight = "700") {
  const [x, y] = pt(r, deg);
  return `    <text x="${n(x)}" y="${n(y)}" transform="rotate(${rotAt(deg)} ${n(x)} ${n(y)})" font-family="${CONFIG.fontStack}" font-size="${size}" font-weight="${weight}" letter-spacing="${CONFIG.letterSpacing}" fill="${CONFIG.textFill}" stroke="${CONFIG.textStroke}" stroke-width="${n(size * 0.055)}" paint-order="stroke" filter="url(#incise)" text-anchor="middle" dominant-baseline="central">${ch}</text>`;
}

/* ============================ defs ============================ */

const defs = `  <defs>
    <radialGradient id="silver" cx="50%" cy="50%" r="50%">
      ${CONFIG.silver.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("\n      ")}
    </radialGradient>

    <!-- 银面高光：左上打光，让盘面像金属而不是灰圆 -->
    <radialGradient id="sheen" cx="34%" cy="28%" r="64%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.38"/>
      <stop offset="52%" stop-color="#ffffff" stop-opacity="0.04"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.20"/>
    </radialGradient>

    <!-- 金边斜面：左上亮、右下暗 -->
    <linearGradient id="goldRim" x1="12%" y1="6%" x2="88%" y2="94%">
      <stop offset="0%" stop-color="${CONFIG.goldLight}"/>
      <stop offset="26%" stop-color="${CONFIG.gold}"/>
      <stop offset="62%" stop-color="${CONFIG.goldMid}"/>
      <stop offset="100%" stop-color="${CONFIG.goldShade}"/>
    </linearGradient>

    <linearGradient id="gold" x1="18%" y1="10%" x2="82%" y2="92%">
      <stop offset="0%" stop-color="${CONFIG.goldLight}"/>
      <stop offset="34%" stop-color="${CONFIG.gold}"/>
      <stop offset="78%" stop-color="${CONFIG.goldMid}"/>
      <stop offset="100%" stop-color="${CONFIG.goldDeep}"/>
    </linearGradient>

    <linearGradient id="goldFace" x1="26%" y1="4%" x2="76%" y2="96%">
      <stop offset="0%" stop-color="#ffeeb0"/>
      <stop offset="40%" stop-color="${CONFIG.gold}"/>
      <stop offset="100%" stop-color="${CONFIG.goldMid}"/>
    </linearGradient>

    <!-- 眼角膜：用「金 → 深金」同一色系，而不是近黑。
         🔴 关键：整枚徽章都是黄金质感，眼眶若压成黑色就成了"金币上挖了个洞"。
         靠明暗差（不是靠换色系）把眼睛从三角里托出来。 -->
    <radialGradient id="eyeField" cx="46%" cy="34%" r="72%">
      <stop offset="0%" stop-color="#d8ae35"/>
      <stop offset="52%" stop-color="#a37c17"/>
      <stop offset="100%" stop-color="#6b4f0c"/>
    </radialGradient>

    <radialGradient id="iris" cx="50%" cy="42%" r="62%">
      <stop offset="0%" stop-color="#fff3bd"/>
      <stop offset="52%" stop-color="${CONFIG.gold}"/>
      <stop offset="100%" stop-color="${CONFIG.goldDeep}"/>
    </radialGradient>

    <!-- 银质细颗粒（静态噪声） -->
    <filter id="grain" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" seed="7" result="noise"/>
      <feColorMatrix in="noise" type="saturate" values="0"/>
      <feComponentTransfer><feFuncA type="linear" slope="0.14"/></feComponentTransfer>
    </filter>

    <!-- 环字"刻进金属"的暗部：光从左上来，故阴影压在左上角 -->
    <filter id="incise" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="-0.7" dy="-0.9" stdDeviation="0.35" flood-color="${CONFIG.inciseColor}" flood-opacity="0.72"/>
    </filter>

    <clipPath id="fieldClip"><circle cx="${C}" cy="${C}" r="${CONFIG.rField}"/></clipPath>
    <clipPath id="eyeLens">
      <path d="M ${C - 46} ${C - 4} Q ${C} ${C - 34} ${C + 46} ${C - 4} Q ${C} ${C + 26} ${C - 46} ${C - 4} Z"/>
    </clipPath>
  </defs>`;

/* ============================ 各图层 ============================ */

// ① 金盘底（整块），随后被银底覆盖中间
const rimBase = `  <circle cx="${C}" cy="${C}" r="${CONFIG.rOuter}" fill="url(#goldRim)"/>`;

// ② 银底：银色圆盘 + 车削同心圈 + 颗粒 + 高光
const field = `  <g clip-path="url(#fieldClip)">
    <circle cx="${C}" cy="${C}" r="${CONFIG.rField}" fill="url(#silver)"/>
    ${Array.from({ length: 22 }, (_, i) => {
      const r = 16 + i * 10;
      return `<circle cx="${C}" cy="${C}" r="${r}" fill="none" stroke="#ffffff" stroke-opacity="${n(0.05 + (i % 3) * 0.016)}" stroke-width="1"/>`;
    }).join("\n    ")}
    <rect x="0" y="0" width="${S}" height="${S}" filter="url(#grain)" opacity="0.55"/>
    <circle cx="${C}" cy="${C}" r="${CONFIG.rField}" fill="url(#sheen)"/>
  </g>`;

// ③ 六芒星网格
function grid() {
  const out = [];
  const R = CONFIG.rGrid;
  out.push(`  <g clip-path="url(#fieldClip)">`);
  for (const ang of CONFIG.gridAngles) {
    const dx = Math.cos(rad(ang));
    const dy = Math.sin(rad(ang));
    const px = -dy;
    const py = dx;
    const span = Math.ceil((R * 1.7) / CONFIG.gridSpacing);
    for (let k = -span; k <= span; k++) {
      const ox = C + px * k * CONFIG.gridSpacing;
      const oy = C + py * k * CONFIG.gridSpacing;
      const L = R * 1.6;
      const d = Math.abs(k) / span;
      out.push(
        `    <line x1="${n(ox - dx * L)}" y1="${n(oy - dy * L)}" x2="${n(ox + dx * L)}" y2="${n(oy + dy * L)}" stroke="${CONFIG.gridColor}" stroke-opacity="${n(CONFIG.gridOpacity * (1 - d * 0.75))}" stroke-width="0.9"/>`
      );
    }
  }
  out.push(`  </g>`);
  out.push(
    `  <g fill="none" stroke="${CONFIG.hexColor}" stroke-opacity="${CONFIG.hexOpacity}" stroke-width="1.8">` +
      `<path d="${triPath(R, -90)}"/><path d="${triPath(R, 90)}"/></g>`
  );
  return out.join("\n");
}

// ④ 金边细节（画在银底之上）
const rimTop = `  <circle cx="${C}" cy="${C}" r="${CONFIG.rField}" fill="none" stroke="${CONFIG.goldShade}" stroke-opacity="0.7" stroke-width="2.5"/>
  <circle cx="${C}" cy="${C}" r="${CONFIG.rRingInner}" fill="none" stroke="url(#goldRim)" stroke-width="2.5"/>
  <circle cx="${C}" cy="${C}" r="${CONFIG.rDots}" fill="none" stroke="${CONFIG.goldMid}" stroke-width="1" stroke-dasharray="2.4 5.6" stroke-opacity="0.85"/>`;

// ⑤ 环字 + 太极（绕满一圈；按用户要求去掉底部的域名文字）
function ring() {
  const out = [];
  // ⚠️ 槽位总数必须是偶数，绕满 360° 之后 LAK / 太极 才能交替闭合
  const slots = CONFIG.ringPairs * 2;
  const stepDeg = 360 / slots;
  for (let i = 0; i < slots; i++) {
    const deg = CONFIG.ringStartDeg + stepDeg * i;
    if (i % 2 === 0) {
      out.push(label(CONFIG.topText, CONFIG.rText, deg, 25));
    } else {
      const [x, y] = pt(CONFIG.rText, deg);
      out.push(yinYang(x, y, CONFIG.yinRadius));
    }
  }
  return out.join("\n");
}

// ⑥ 中央徽章：金三角 + 权势之眼
function center() {
  const outer = `M ${C} 92 L ${C + 118} 296 L ${C - 118} 296 Z`;
  const inner = `M ${C} 176 L ${C + 56} 260 L ${C - 56} 260 Z`;
  const ex = C;
  const ey = C - 4; // 眼睛中心（与 eyeLens 裁剪路径一致）
  // 雕刻排线：用**深金**而不是亮金。眼眶已是金色，亮金线在上面等于没画。
  const hatch = Array.from({ length: 22 }, (_, i) => {
    const a = (360 / 22) * i;
    const r0 = 18;
    const r1 = 48;
    return `<line x1="${n(ex + r0 * Math.cos(rad(a)))}" y1="${n(ey + r0 * Math.sin(rad(a)))}" x2="${n(ex + r1 * Math.cos(rad(a)))}" y2="${n(ey + r1 * Math.sin(rad(a)))}" stroke="#6b4f0c" stroke-opacity="0.42" stroke-width="1"/>`;
  }).join("\n      ");

  return `  <path d="${outer}" fill="none" stroke="url(#gold)" stroke-width="21" stroke-linejoin="round"/>
  <path d="${outer}" fill="none" stroke="${CONFIG.goldShade}" stroke-width="1.2" stroke-opacity="0.65" stroke-linejoin="round"/>

  <path d="${inner}" fill="url(#goldFace)" stroke="${CONFIG.goldDeep}" stroke-width="1.6" stroke-linejoin="round"/>

  <path d="M ${ex - 46} ${ey} Q ${ex} ${ey - 30} ${ex + 46} ${ey} Q ${ex} ${ey + 30} ${ex - 46} ${ey} Z"
        fill="url(#eyeField)" stroke="#4a3406" stroke-width="1.5"/>

  <g clip-path="url(#eyeLens)">
      ${hatch}
  </g>
  <circle cx="${ex}" cy="${ey}" r="13.5" fill="url(#iris)" stroke="#4a3406" stroke-width="1.1"/>
  <circle cx="${ex}" cy="${ey}" r="5.4" fill="#2a1e04"/>
  <circle cx="${n(ex - 4.4)}" cy="${n(ey - 4.4)}" r="2.5" fill="#fff8dd" opacity="0.92"/>

  <path d="M ${ex - 50} ${ey} Q ${ex} ${ey - 36} ${ex + 50} ${ey}" fill="none" stroke="#fff4c2" stroke-width="2.6" stroke-linecap="round"/>
  <path d="M ${ex - 50} ${ey} Q ${ex} ${ey + 33} ${ex + 50} ${ey}" fill="none" stroke="${CONFIG.goldMid}" stroke-width="1.8" stroke-linecap="round" opacity="0.9"/>

  <rect x="${C - 72}" y="262" width="144" height="7" rx="2" fill="url(#gold)" stroke="${CONFIG.goldShade}" stroke-width="0.8"/>`;
}

/* ============================ 输出 ============================ */

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${S}" height="${S}" role="img" aria-label="LAK Logo">
  <title>LAK</title>
  <!-- 本文件由 scripts/build-logo.js 生成，请勿手改；改参数后重新运行 -->
${defs}

  <!-- ① 金盘底（随后被银底覆盖中间）-->
${rimBase}

  <!-- ② 银底 -->
${field}

  <!-- ③ 六芒星网格 -->
${grid()}

  <!-- ④ 金边细节 -->
${rimTop}

  <!-- ⑤ 环字 + 阴阳太极 -->
${ring()}

  <!-- ⑥ 中央徽章 -->
${center()}
</svg>
`;

const out = path.join(__dirname, "..", "assets", "img", "lak-logo.svg");
fs.writeFileSync(out, svg, "utf8");

console.log("已生成 :", out);
console.log("大小   :", (Buffer.byteLength(svg, "utf8") / 1024).toFixed(1), "KB");
console.log("内嵌位图:", /<image/.test(svg) ? "⚠️ 有（不应该出现）" : "无 ✅");
console.log("图层顺序: 金盘底 → 银底 → 网格 → 金边细节 → 环字 → 中央徽章");
