/**
 * 在原版 LAK logo 上做**四处定点修改**（用户 2026-09-17 指定）
 *
 *   ① 13 颗星          → 黑白阴阳太极
 *   ② LAK 环字         → 古朴字体（用户原话：「像中国的象形文字那种」）
 *   ③ 底部域名         → 删除 LAKBTC.COM
 *   ④ 扭索纹(guilloche) → 道教八卦爻线
 *
 * 🔴 「其他地方不要动」：深绿底、金边、金三角、内嵌的照片眼睛一律保留。
 *    故本脚本**只做字符串定点替换**，且每个锚点都断言必须命中 ——
 *    锚点找不到就报错退出，绝不"猜着改"。
 *
 * 用法：node scripts/apply-logo-tweaks.js
 * 输出：原地改写 assets/img/lak-logo.svg（原版在 git 里，可随时 git checkout 还原）
 *
 * ⚠️ 与 scripts/build-logo.js 的关系：那个生成器产出的是**另一套设计**（白银底 + 矢量眼睛），
 *    已废弃、不属于当前品牌稿。本脚本操作的才是**现行** logo。两者不要混用。
 */
console.error(
  "retired: the official LAK logo is assets/img/lak-logo.svg (same mark as assets/brand/ and listing-assets/). This script rewrites the old eye mark and must not be run."
);
process.exit(1);

const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "..", "assets", "img", "lak-logo.svg");
let svg = fs.readFileSync(FILE, "utf8");

/** 断言替换命中；没命中说明源文件结构变了，必须停下来看 */
function must(from, to, label) {
  if (svg.indexOf(from) < 0) {
    console.error(`❌ 锚点未命中：${label}`);
    console.error("   源文件结构可能已变，请先核对再改。");
    process.exit(1);
  }
  svg = svg.replace(from, to);
  console.log(`  ✅ ${label}`);
}

/* ───────────── ① 阴阳太极：在 defs 里加定义，沿用原星星的半径与角度 ───────────── */

// 原星星多边形：points="256,28 …" —— 其中心约在 (256, 40.6)，半径 216
const TAIJI = `    <g id="taiji">
      <circle cx="256" cy="40.6" r="13" fill="#ffffff"/>
      <path d="M 256,27.6 A 13,13 0 0 1 256,53.6 Z" fill="#0b0b0b"/>
      <circle cx="256" cy="47.1" r="6.5" fill="#0b0b0b"/>
      <circle cx="256" cy="34.1" r="6.5" fill="#ffffff"/>
      <circle cx="256" cy="34.1" r="2.2" fill="#0b0b0b"/>
      <circle cx="256" cy="47.1" r="2.2" fill="#ffffff"/>
      <circle cx="256" cy="40.6" r="13" fill="none" stroke="#d9a72c" stroke-width="1.6"/>
    </g>
  </defs>`;

must("  </defs>", TAIJI, "① 在 defs 中加入 <g id=\"taiji\">");

/**
 * 太极与环字**共用同一圈**，交替排列（用户 2026-09-17 明确要求：
 * 「LAK · 太极 · LAK · 太极 · … 的一圈」）
 *
 * 6 个太极 + 6 个 LAK = 12 个槽位，每格 30°。
 *   太极在 0° / 60° / … / 300°（含正上、正下）
 *   LAK  在 30° / 90° / … / 330°（正好落在两太极中间）
 * 半径与环字一致（太极定义在 r≈215，环字基线 206、字身高约 16 → 视觉中心也在 215 附近）
 */
const TAIJI_ANGLES = [0, 60, 120, 180, 240, 300];
const taijiGroup = [
  "  <!-- 6 个黑白阴阳太极，与 6 个 LAK 环字交替排成一圈 -->",
  "  <g>",
  ...TAIJI_ANGLES.map((a) => `    <use href="#taiji" transform="rotate(${a} 256 256)"/>`),
  "  </g>",
].join("\n");

const starBlock = /[ \t]*<!-- 13 颗星（1 美元纸币元素） -->[\s\S]*?<\/g>/;
if (!starBlock.test(svg)) {
  console.error("❌ 锚点未命中：找不到「13 颗星」整组");
  process.exit(1);
}
svg = svg.replace(starBlock, taijiGroup);
console.log(`  ✅ ① 星星整组替换为 ${TAIJI_ANGLES.length} 个太极（与环字交替成圈）`);

// 星星的 polygon 定义已无人引用 —— 留着不影响渲染，但删掉更干净
must(
  `    <polygon id="star" points="256,28 259.4,37.3 269.3,37.7 261.5,43.8 264.2,53.3 256,47.8 247.8,53.3 250.5,43.8 242.7,37.7 252.6,37.3"/>\n`,
  "",
  "① 删除已无人引用的星形定义"
);

/* ───────────── ② LAK 环字：换成古朴字体 ───────────── */

must(
  `font-family="Georgia, 'Times New Roman', serif" font-size="21" letter-spacing="3.2"`,
  `font-family="'STKaiti','KaiTi','楷体','STSong','SimSun','Book Antiqua',Georgia,serif" font-size="23" letter-spacing="4.6"`,
  "② LAK 环字改用古朴字体（楷/宋系，字形更接近手写古体）"
);

/* ───────────── ③ 删除底部域名 ───────────── */

must(
  `  <text font-family="Georgia, 'Times New Roman', serif" font-size="27" letter-spacing="5" fill="url(#gold)">\n    <textPath href="#arcBottom" startOffset="50%" text-anchor="middle">LAKBTC.COM</textPath>\n  </text>\n`,
  "",
  "③ 删除底部域名 LAKBTC.COM"
);

/* ───────────── ④ 扭索纹 → 八卦爻线 ───────────── */

// 先天八卦，自正上方顺时针。每卦 3 爻，1=阳(整线) 0=阴(断线)，自下而上
const BAGUA = [
  [1, 1, 1], // 乾 ☰
  [1, 1, 0], // 兑 ☱
  [1, 0, 1], // 离 ☲
  [1, 0, 0], // 震 ☳
  [0, 1, 1], // 巽 ☴
  [0, 1, 0], // 坎 ☵
  [0, 0, 1], // 艮 ☶
  [0, 0, 0], // 坤 ☷
];

/**
 * 八卦阵 —— 铺满整个金圈内的盘面（用户明确要求：
 * 「八卦阵的线条，像一开始那个一样在整个黄金圈子内的平面」）
 *
 * 构成：外圈 8 卦 + 两层嵌套八边形 + 8 条辐线。
 * ⚠️ 亮度沿用原扭索纹的 0.22 档 —— 它是**底纹**，不能压过中央的金三角与眼睛。
 * 🔴 爻线必须用 <rect> 不能用 <line>：fill/stroke=url(#gold) 是 objectBoundingBox 渐变，
 *    <line> 的包围盒高度为 0 → 渐变解析不出来 → 整条线被画成透明（踩过一次）。
 */
function baguaMarkup() {
  const cx = 256;
  const cy = 256;
  // 角度：0° = 正上方，顺时针
  const at = (deg, r) => {
    const a = ((deg - 90) * Math.PI) / 180;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  };
  const f = (v) => v.toFixed(2);
  const out = [];

  // ① 三层嵌套八边形（顶点落在八卦方位上）
  // 🔴 2026-09-17 用户要求：「八卦阵线条可以扩大到黄金圈内边缘」
  //    黄金内边缘 = 粗金环 r=246 − 描边 4 → r=242；八边形**顶点**取 240（留 2px 余量，
  //    免得压到金环的描边）。三层按原比例 140:88:40 等比放大，倍率 240/140 ≈ 1.714
  //    → 240 / 151 / 69。
  // ⚠️ 顶点在 240、边的中点只有 240×cos22.5° ≈ 222 —— 这是八边形的固有形状，
  //    不能为了"边也贴到边缘"把顶点推到 261（会穿出金圈）。
  for (const r of [240, 151, 69]) {
    const pts = Array.from({ length: 8 }, (_, i) => at(i * 45, r));
    const d = "M " + pts.map((p) => `${f(p[0])},${f(p[1])}`).join(" L ") + " Z";
    out.push(`    <path d="${d}" fill="none" stroke="url(#gold)" stroke-width="1.4"/>`);
  }

  // ② 8 条辐线，把三层八边形串起来（原先还有一段 [144,174] 通向已删除的卦相符号）
  //    放大后这两段会穿过 r≈202~228 的环字/太极区 —— 没关系，
  //    图层顺序保证太极与环字压在线条之上（用户指定）。
  for (let i = 0; i < 8; i++) {
    const segs = [
      [69, 151],
      [151, 240],
    ];
    for (const [r1, r2] of segs) {
      const [x1, y1] = at(i * 45, r1);
      const [x2, y2] = at(i * 45, r2);
      out.push(
        `    <path d="M ${f(x1)},${f(y1)} L ${f(x2)},${f(y2)}" fill="none" stroke="url(#gold)" stroke-width="1.1"/>`
      );
    }
  }

  // ③ 原本这里画 8 组三爻卦相（☰☱☲☳☴☵☶☷）。
  //    用户 2026-09-17 明确要求去掉：「不要那个八卦的卦相图 我要的是八卦阵的线条就行了」
  //    → 只保留上面的嵌套八边形与辐线。
  return out.join("\n");
}

must(
  `  <!-- 美元纸币风格扭索纹（guilloche） -->\n  <g fill="none" stroke="url(#gold)" stroke-opacity="0.22" stroke-width="1.2">\n    <ellipse cx="256" cy="256" rx="200" ry="86"/>\n    <ellipse cx="256" cy="256" rx="200" ry="86" transform="rotate(30 256 256)"/>\n    <ellipse cx="256" cy="256" rx="200" ry="86" transform="rotate(60 256 256)"/>\n    <ellipse cx="256" cy="256" rx="200" ry="86" transform="rotate(90 256 256)"/>\n    <ellipse cx="256" cy="256" rx="200" ry="86" transform="rotate(120 256 256)"/>\n    <ellipse cx="256" cy="256" rx="200" ry="86" transform="rotate(150 256 256)"/>\n  </g>`,
  `  <!-- 道教八卦爻线（先天八卦，自正上方顺时针） -->\n  <g stroke-opacity="0.5">\n${baguaMarkup()}\n  </g>`,
  "④ 扭索纹替换为八卦爻线"
);

/* ───────────── ⑤ 图层顺序：金 A + 权势之眼 → 八卦阵 → 太极 / 环字 ───────────── */

/**
 * 用户 2026-09-17 指定：
 *   「图层放在黄金 A 和权势之眼上面，黑白太极 LAK 的图层又放在八卦阵线条的上面」
 *
 * 目标（由下到上）：币面底板 → 金 A → 权势之眼 → 八卦阵线条 → 太极 → LAK 环字
 *
 * 原版顺序里八卦阵（占的是原扭索纹的位置）在**最前面**，被金 A 整块压住 —— 正好反了。
 * 这里把「金 A + 权势之眼」整段搬到八卦阵之前即可。
 *
 * ⚠️ 用**按行搬运**而不是正则：
 *    - A 块里有嵌套 <g>，非贪婪的 /<\/g>/ 会提前截断；
 *    - 眼块含几千字符的 base64，正则回溯代价大。
 * 幂等：若已是目标顺序则跳过，重复执行不会来回搬。
 */
const lines = svg.split("\n");
const lineIdx = (needle) => {
  const i = lines.findIndex((l) => l.includes(needle));
  if (i < 0) {
    console.error(`❌ ⑤ 图层重排失败：找不到锚点「${needle}」`);
    process.exit(1);
  }
  return i;
};

const iA = lineIdx("<!-- 大写字母 A（金属浮雕质感） -->");
const iEye = lineIdx("<!-- 全视之眼");
const iEnd = lineIdx("<!-- 纸币底纹装饰线"); // 眼块之后的第一个锚点 = 搬运终点（不含）
const iBagua = lineIdx("<!-- 道教八卦爻线");

if (!(iA < iEye && iEye < iEnd)) {
  console.error(`❌ ⑤ 图层重排失败：A(${iA}) / 眼(${iEye}) / 终点(${iEnd}) 的先后不符合预期`);
  process.exit(1);
}

if (iBagua > iA) {
  console.log("  ℹ️  ⑤ 图层顺序已是目标状态，跳过");
} else {
  const moved = lines.splice(iA, iEnd - iA); // 搬出「A + 眼」及其中间全部内容
  const at = lines.findIndex((l) => l.includes("<!-- 道教八卦爻线"));
  lines.splice(at, 0, ...moved); // 插到八卦阵之前
  svg = lines.join("\n");
  console.log("  ✅ ⑤ 图层重排：金 A + 权势之眼 移到八卦阵之前（由下到上 = A → 眼 → 八卦阵 → 太极 → 环字）");
}

/* ─────── ⑥ 把「金 A + 权势之眼」作为一个整体居中于圆心 ─────── */

/**
 * 用户 2026-09-17：「黄金 A 和权势之眼是一个整体，尽量放在整个圈的中心位置」
 *
 * 做法：用一个 <g transform> 把这**两块包成一层整体**再平移，而不是逐个改内部坐标。
 *   ① A 有 6 条带各自 transform 的浮雕副本、眼还有 filter —— 逐个改必漏；
 *   ② 想还原只需删掉这一层 <g>，不会留下"改了一半"的状态。
 *
 * 📐 平移量取的是**含描边的可见包围盒**，不是路径坐标（路径坐标会算错）：
 *    A = 折线 M150,420 L256,150 L362,420，stroke-width 32，顶点 stroke-linejoin="miter"
 *      · 顶角 θ = 2·atan(106/270) = 42.85° → miter 延伸 halfW/sin(θ/2) = 16/sin(21.4°) ≈ 43.9
 *        → 尖端 y ≈ 150 − 43.9 = 106.1（miterlimit=10 → 上限 160，未被截断）
 *      · 底脚是 butt cap（斜线端不沿线段延伸）→ 角点 y = 420 + 16·cos(斜角) ≈ 425.9
 *      · x 角点 ≈ 135.1 ~ 377.9 → 中心 256.5 ⇒ 横向本来就居中，dx = 0
 *    A 的横杠（181,346→331,346 宽 28）与权势之眼（x 199~313, y 234~332）
 *      都完整落在上述范围内 ⇒ **不改变整体包围盒**。
 *    → 整体中心 (256.5, 266.0) vs 圆心 (256, 256) ⇒ **上移 10px**
 *
 * ⚠️ mask / clipPath 在「引用它的元素当前的用户坐标系」里解析，
 *    所以这层 <g> 的平移会一并带上它们，无需另行处理。
 */
const CENTER_DY = -10;
const CENTER_OPEN = `  <g transform="translate(0 ${CENTER_DY})">`;

if (lines.some((l) => l.includes(CENTER_OPEN.trim()))) {
  console.log("  ℹ️  ⑥ 居中层已存在，跳过");
} else {
  const aLine = lines.findIndex((l) => l.includes("<!-- 大写字母 A（金属浮雕质感） -->"));
  const baguaLine = lines.findIndex((l) => l.includes("<!-- 道教八卦爻线"));
  if (aLine < 0 || baguaLine < 0 || baguaLine < aLine) {
    console.error(`❌ ⑥ 居中失败：锚点异常（A=${aLine}, 八卦阵=${baguaLine}）`);
    process.exit(1);
  }
  lines.splice(baguaLine, 0, "  </g>"); // 先插后面的结束标签，避免影响 aLine 索引
  lines.splice(aLine, 0, CENTER_OPEN); // 再插开始标签
  svg = lines.join("\n");
  console.log(`  ✅ ⑥ 「金 A + 权势之眼」合并为一层整体，上移 ${-CENTER_DY}px（包围盒中心对齐圆心）`);
}

/* ───────────── 落盘 ───────────── */

fs.writeFileSync(FILE, svg, "utf8");
console.log("");
console.log("已写入 :", FILE);
console.log("大小   :", (Buffer.byteLength(svg, "utf8") / 1024).toFixed(1), "KB");
console.log("自检   :", {
  剩余星星引用: (svg.match(/#star/g) || []).length,
  太极引用: (svg.match(/#taiji/g) || []).length,
  域名残留: /LAKBTC\.COM/.test(svg),
  八卦爻线条数: (svg.match(/height="5" fill="url\(#gold\)"/g) || []).length,
  内嵌眼睛在位: /<image/.test(svg),
});
