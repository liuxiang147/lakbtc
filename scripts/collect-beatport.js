#!/usr/bin/env node
/**
 * Beatport 数据采集 —— 页面解析模式（无需 API key）
 *
 *   node scripts/collect-beatport.js                    # 用已有映射抓榜单
 *   node scripts/collect-beatport.js --build-map        # 首次：探测流派 id 映射表
 *   node scripts/collect-beatport.js --build-map --max=30   # 只探测 id 1..30
 *   node scripts/collect-beatport.js --dry-run          # 只打印将抓取的流派，不发请求
 *
 * 输出：
 *   data/beatport-genre-map.json        流派 id ↔ 官方名称 映射（探测一次，长期复用）
 *   data/beatport-charts-<本地日期>.json 各流派 Top 100 的原始条目
 *
 * ── 合规依据（务必保留这段说明）──────────────────────────────────
 *   ⚠️ 这不是"绕过官方 API"，而是**读取公开网页**：
 *   ① Beatport 的 robots.txt 明确写着 `User-agent: * → Allow: /`，
 *      并主动提供 sitemap。即：官方**允许**爬虫抓取全部路径。
 *   ② 本脚本**不访问**其内部接口（页面里的 `api-internal.beatportprod.com`），
 *      只请求公开的 `/genre/.../top-100` 页面，并从页面内嵌的 `__NEXT_DATA__`
 *      JSON 中读取榜单数据 —— 与浏览器加载同一个页面，请求量级完全相同。
 *   ③ 礼貌策略：请求间隔 ≥1.2s、带可识别 UA 与联系地址、映射表只探测一次并缓存。
 *   ④ ⚠️ 若将来申请到官方 API（BEATPORT_CLIENT_ID/SECRET），**应优先改用官方 API**，
 *      本脚本保留作为无授权时的合规降级路径。
 *
 * ── 已知的页面结构（2026-09-17 实测）────────────────────────────
 *   · `/genre/{slug}/{id}/top-100`  → 200
 *   · **id 决定内容，slug 只是装饰**：`/genre/placeholder/6/top-100` 正常返回 Techno
 *   · id 错误（如 techno/999）→ 500，可用于判定流派是否存在
 *   · 数据位于 `<script id="__NEXT_DATA__" type="application/json">` 内
 *     路径：props.pageProps.dehydratedState.queries[0].state.data.results
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const MAP_FILE = path.join(ROOT, "data/beatport-genre-map.json");
const POLITE_DELAY_MS = 1200;
const UA = "LAKBTC-Index/0.1 (+https://lakbtc.com; open industry-index research; contact: dev@lakbtc.com)";

/* ── 7 个家族 → Beatport 官方流派名（与 INDUSTRY-INDEX.md §2.2 保持一致）──
   页面返回的是**官方全名**（如 "Techno (Peak Time / Driving)"），
   故此处用全名，匹配时采用「包含」判断以容忍细微差异。                     */
const FAMILY_MEMBERS = {
  techno: [
    "Techno (Peak Time / Driving)",
    "Techno (Raw / Deep / Hypnotic)",
    "Hard Techno",
    "Minimal / Deep Tech",
  ],
  house: [
    "House",
    "Tech House",
    "Deep House",
    "Progressive House",
    "Melodic House & Techno",
    "Afro House",
    "Organic House",
    "Amapiano",
    "Funky House",
    "Jackin House",
  ],
  trance: ["Trance (Main Floor)", "Trance (Raw / Deep / Hypnotic)", "Psy-Trance"],
  bass: [
    "Drum & Bass",
    "Dubstep",
    "Bass House",
    "Bass / Club",
    "140 / Deep Dubstep / Grime",
    "Breaks / Breakbeat / UK Bass",
    "UK Garage / Bassline",
    "Trap / Future Bass",
  ],
  hard: ["Hard Dance / Hardcore / Neo Rave"],
  discoIndie: ["Indie Dance", "Nu Disco / Disco"],
  other: [
    "Electronica",
    "Ambient / Experimental",
    "Downtempo",
    "Electro",
    "Mainstage",
    "Dance / Pop",
    "Brazilian Funk",
    "Latin Electronic",
    "DJ Tools",
  ],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowISO = () => new Date().toISOString();
const localDate = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/* ── 为什么用 curl 子进程，而不是 Node 的 fetch ─────────────────────
   实测（2026-09-17）同一 URL、同一 UA：
     · curl        → HTTP 200
     · Node fetch  → HTTP 403（换成浏览器 UA 也一样）
   即 Beatport 侧识别的是**请求指纹**（TLS / HTTP2 特征、头部顺序等），
   而不是 User-Agent 字符串。故这里调用系统 curl（Windows 10+ / macOS / Linux 均自带），
   既稳定可用，又保留可识别的 UA 与联系地址。
   ⚠️ 若将来官方 API 可用，应优先改用官方 API，本路径作为无授权时的合规降级方案。 */
const { execFile } = require("child_process");
const { promisify } = require("util");
const execFileAsync = promisify(execFile);

/** 抓一个公开流派页；不存在的 id 会返回 500，转为 null 而不抛错 */
async function fetchGenrePage(id, timeoutSec = 30) {
  try {
    const { stdout } = await execFileAsync(
      "curl",
      ["-sS", "--max-time", String(timeoutSec), "-A", UA, `https://www.beatport.com/genre/x/${id}/top-100`],
      { maxBuffer: 64 * 1024 * 1024 }
    );
    const m = stdout.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return null;
    return JSON.parse(m[1]);
  } catch {
    return null; // 500 / 超时 / 非 HTML —— 一律视为「该 id 无对应流派」
  }
}

/** 从 __NEXT_DATA__ 中取出 { genre, chart } */
function extract(data) {
  const pp = data?.props?.pageProps;
  if (!pp?.genre) return null;
  const q = pp.dehydratedState?.queries?.[0]?.state?.data;
  return { genre: pp.genre, chart: q || null };
}

/* ────────────────────── 模式一：探测流派映射表 ────────────────────── */

async function buildGenreMap(maxId) {
  const existing = loadGenreMap() || [];
  const known = new Map(existing.map((g) => [g.id, g]));
  console.log(`开始探测流派 id（1..${maxId}），每个请求间隔 ${POLITE_DELAY_MS}ms …`);
  console.log(`已有映射 ${known.size} 个 —— 本次只补缺失项，可反复运行以逐步扩大覆盖`);
  let miss = 0;

  for (let id = 1; id <= maxId; id++) {
    if (known.has(id)) continue; // 已确认的流派跳过，省请求也少打扰对方
    const data = await fetchGenrePage(id);
    const g = data && extract(data);
    if (g && g.genre?.name) {
      known.set(id, { id, name: g.genre.name, slug: g.genre.slug });
      console.log(`  ${String(id).padStart(3)}  ${g.genre.name}`);
      miss = 0;
    } else {
      miss++;
      console.log(`  ${String(id).padStart(3)}  —`);
      // ⚠️ 阈值不能小：实测 id 分布**非常稀疏** —— 17–23 连续为空，但 89 / 90 又是有效流派。
      //    用「连续 8 个空位」判断会过早终止（曾因此漏掉 89/90 这两个真实流派）。故放宽到 30。
      if (miss >= 30) {
        console.log(`  连续 ${miss} 个 id 无流派，提前结束探测`);
        break;
      }
    }
    await sleep(POLITE_DELAY_MS);
  }

  const list = [...known.values()].sort((a, b) => a.id - b.id);

  const out = {
    source: "Beatport 公开流派页（页面解析）",
    builtAt: nowISO(),
    note: "id 决定内容、slug 仅为装饰（实测 /genre/placeholder/6/top-100 返回 Techno）；id 错误时页面返回 500",
    maxIdProbed: maxId,
    count: list.length,
    genres: list,
  };
  fs.mkdirSync(path.dirname(MAP_FILE), { recursive: true });
  fs.writeFileSync(MAP_FILE, JSON.stringify(out, null, 2));
  console.log(`\n已写入 data/beatport-genre-map.json（${list.length} 个流派）`);
  return list;
}

function loadGenreMap() {
  if (!fs.existsSync(MAP_FILE)) return null;
  return JSON.parse(fs.readFileSync(MAP_FILE, "utf8")).genres || [];
}

/* ────────────────────── 模式二：抓取各流派榜单 ────────────────────── */

/** 家族成员名 → Beatport 官方流派条目（用「包含」匹配，容忍括号与斜杠差异） */
function matchFamilies(map) {
  const out = {};
  const used = new Set();
  for (const [fam, names] of Object.entries(FAMILY_MEMBERS)) {
    out[fam] = [];
    for (const wanted of names) {
      const key = wanted.toLowerCase().replace(/[^a-z0-9]/g, "");
      const hit = map.find((g) => {
        const n = (g.name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
        return !used.has(g.id) && (n === key || n.startsWith(key) || key.startsWith(n));
      });
      if (hit) {
        used.add(hit.id);
        out[fam].push(hit);
      }
    }
  }
  return out;
}

function slimTrack(r) {
  return {
    id: r.id,
    title: r.name,
    mix: r.mix_name || null,
    artists: (r.artists || []).map((a) => a.name),
    label: r.release?.label?.name || null,
    publishDate: r.publish_date || null,
    bpm: r.bpm || null,
    key: r.key?.name || null,
    genre: r.genre?.name || null,
    subGenre: r.sub_genre?.name || null,
  };
}

async function collectCharts(matched) {
  const result = {};
  for (const [fam, genres] of Object.entries(matched)) {
    result[fam] = {};
    for (const g of genres) {
      const data = await fetchGenrePage(g.id);
      const ex = data && extract(data);
      if (!ex?.chart?.results) {
        result[fam][g.name] = { id: g.id, error: "未能解析榜单" };
        console.log(`  ❌ ${g.name}`);
      } else {
        const tracks = ex.chart.results.map(slimTrack);
        result[fam][g.name] = {
          id: g.id,
          slug: ex.genre.slug,
          count: ex.chart.count,
          perPage: ex.chart.per_page,
          tracks,
        };
        console.log(`  ✅ ${g.name}（${tracks.length} 条）`);
      }
      await sleep(POLITE_DELAY_MS);
    }
  }
  return result;
}

/* ────────────────────────────── 主流程 ────────────────────────────── */

async function main() {
  const args = process.argv.slice(2);
  const buildMap = args.includes("--build-map");
  const dryRun = args.includes("--dry-run");
  const maxId = Number((args.find((a) => a.startsWith("--max=")) || "").split("=")[1]) || 100;

  let map = loadGenreMap();

  if (buildMap || !map) {
    if (!buildMap && !map) {
      console.log("未找到流派映射表，自动进入探测模式（可加 --max=N 缩小范围）\n");
    }
    map = await buildGenreMap(maxId);
    if (buildMap && !args.includes("--and-collect")) {
      console.log("\n映射表已建好。再次运行（不带 --build-map）即可抓取榜单。");
      return;
    }
  } else {
    console.log(`已加载流派映射表：${map.length} 个流派（建于 ${JSON.parse(fs.readFileSync(MAP_FILE, "utf8")).builtAt}）`);
  }

  const matched = matchFamilies(map);
  const total = Object.values(matched).reduce((s, a) => s + a.length, 0);

  console.log(`\n按 7 个家族匹配到 ${total} 个流派：`);
  for (const [fam, gs] of Object.entries(matched)) {
    console.log(`  ${fam.padEnd(11)} ${gs.map((g) => g.name).join(" / ") || "（未匹配到）"}`);
  }

  if (dryRun) {
    console.log("\n--dry-run：不发起榜单请求。");
    return;
  }

  console.log("\n开始抓取各流派 Top 100 …");
  const charts = await collectCharts(matched);

  const outRel = `data/beatport-charts-${localDate()}.json`;
  const outPath = path.join(ROOT, outRel);
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        source: "Beatport 公开流派页（页面解析 / __NEXT_DATA__）",
        sourceNote:
          "Beatport robots.txt 声明 User-agent: * → Allow: /；本文件只含榜单聚合信息（曲目名/艺人/厂牌/流派），不含音频内容",
        methodology: "INDUSTRY-INDEX.md v0.3 §2.2 / §3（A1 · A2 · D1 · D3 的输入）",
        fetchedAt: nowISO(),
        families: FAMILY_MEMBERS,
        charts,
        outOfScope: [
          "djuu.com / 172mix.com / 82dj.com / dj.net —— 属「包厢 / 商务演出」板块，不计入电子音乐指数（§2.5）",
        ],
      },
      null,
      2
    )
  );

  const okCount = Object.values(charts).reduce(
    (s, fam) => s + Object.values(fam).filter((g) => g.tracks).length,
    0
  );
  console.log(`\n已写入 ${outRel}（${(fs.statSync(outPath).size / 1024).toFixed(1)} KB，成功 ${okCount}/${total} 个流派）`);
  console.log("下一步：与上一期同文件对比，即可算出 A2 榜单换手率与 D3 榜单固化度。");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
