#!/usr/bin/env node
/**
 * 行业指数 · 数据采集脚本
 *
 *   node scripts/collect-index.js                 采集全部已配置数据源
 *   node scripts/collect-index.js --only=spotify  只采集指定源
 *   node scripts/collect-index.js --dry-run       只检查配置，不发请求
 *
 * 输出：data/index-sources-<YYYY-MM-DD>.json
 *
 * ── 为什么单独一个脚本 ─────────────────────────────────────────────
 * INDUSTRY-INDEX.md 定义的指标分散在多个外部平台，与链上合约脚本无关，
 * 需要能脱离 hardhat 独立运行（不引入 web3 依赖）。
 *
 * ── 设计原则（与 INDUSTRY-INDEX.md §4.3 一致）─────────────────────
 *   1. **缺数据就留空并说明** —— 绝不插值、平滑、填默认值或伪造精度。
 *      任何未取到的指标一律写入 `error` 字段，由下游决定如何处理。
 *   2. **记录取数时刻** —— 每个源都带 `fetchedAt`，便于复核与对时。
 *   3. **不合成指数** —— 本脚本只采集与落盘；指数合成另行实现，
 *      这样第三方可以拿同一份原始数据独立重算。
 *
 * ── 各源的现实情况（务必先读，避免白忙）──────────────────────────
 *   ✅ Spotify      —— 完全可实现，免费。需在 developer.spotify.com 建应用拿
 *                      SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET，走
 *                      Client Credentials 流程，无需用户授权。
 *   ⚠️ Beatport     —— 有官方开发者 API（api.beatport.com/v4/docs/），但要注册
 *                      开发者账号并走 OAuth。端点路径请以官方文档为准，
 *                      本文件里的路径按 v4 惯例书写，**未经验证**。
 *   ⚠️ SoundCloud   —— API 需注册应用，历史上曾长期关闭新应用注册，
 *                      先确认能否拿到 key 再投入时间。
 *   📄 NTIA × NIQ   —— 免费 PDF 季度报告，**无 API**。需要下载 PDF 后手工
 *                      或另行解析（本脚本只登记来源与链接）。
 *   📄 Live Nation  —— 财报新闻稿（HTML），`on-site spending per fan` 等
 *                      指标需从文中提取，**不适合纯脚本抓取**，建议人工录入。
 *   📄 中国演出行业协会 / 文旅部 —— 简报以网页 / PDF 发布，同样建议人工录入。
 *
 *   换句话说：**能自动化的先自动化（Spotify），其余建立"人工录入"通道。**
 *   指数 v0.1 只有 3–5 个指标，人工录入是完全可接受的起步方式。
 */
require("dotenv").config();
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");

const nowISO = () => new Date().toISOString();

/**
 * 文件名用**本地日期**而非 UTC。
 * 否则在 UTC+8 的早晨会出现「本地已是 17 日、文件名却是 09-16」这种容易误读的情况
 * —— 指数报告的期次归属必须与发布方所在时区一致。
 * `generatedAt` 仍保留精确的 UTC ISO 时间戳，可追溯性不受影响。
 */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function fetchJSON(url, opts = {}, timeoutMs = 20000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal });
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = { _raw: text.slice(0, 500) };
    }
    if (!res.ok) {
      const msg = body?.error?.message || body?.error_description || `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return body;
  } finally {
    clearTimeout(timer);
  }
}

/* ══════════════════════════ A3 · Spotify ══════════════════════════ */

async function spotifyToken() {
  const id = process.env.SPOTIFY_CLIENT_ID;
  const secret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!id || !secret) throw new Error("缺少 SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET");

  const basic = Buffer.from(`${id}:${secret}`).toString("base64");
  const body = await fetchJSON("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!body.access_token) throw new Error("未取得 access_token");
  return body.access_token;
}

/* ── 流派家族（与 INDUSTRY-INDEX.md §2.2 保持一致）────────────────────
   电子音乐风格分化显著：子流派走势经常相反，合并成一个数只会互相抵消。
   故指数按 **7 个家族**分别计算，见方法论 v0.2。

   ⚠️ 家族是**本指数为分析引入的聚合层**，不是 Beatport 的官方层级
      （官方只有 genre 与 sub-genre 两级）。
   ⚠️ Spotify 的 `genre:` 过滤**不精确**（并非所有端点支持，标签由平台决定），
      因此这里只把它当作「检索命中数」的**代理**，**不作流派归属的权威依据**。
      权威流派标签应以 Beatport 的 genre / sub-genre 为准。            */
const FAMILIES = {
  techno: { label: "Techno", queries: ['genre:"techno"', 'genre:"minimal"'] },
  house: {
    label: "House",
    queries: ['genre:"house"', 'genre:"tech house"', 'genre:"deep house"', 'genre:"progressive house"'],
  },
  trance: { label: "Trance / Psy", queries: ['genre:"trance"', 'genre:"psytrance"'] },
  bass: { label: "Bass", queries: ['genre:"drum and bass"', 'genre:"dubstep"'] },
  hard: { label: "Hard", queries: ['genre:"hardstyle"', 'genre:"hardcore"'] },
  discoIndie: { label: "Disco / Indie", queries: ['genre:"disco"', 'genre:"indie dance"'] },
  other: { label: "Electronic / 其他", queries: ['genre:"electronica"', 'genre:"ambient"', 'genre:"downtempo"'] },
};

/**
 * A3 流媒体热度（**分流派**，代理指标）
 *
 * ⚠️ 诚实说明：Spotify 的公开 API **不提供"某曲目播放量"**，
 *    也**不支持精确的 genre 过滤**（`genre:` 仅部分端点有效）。
 *    因此这里用「按关键词检索命中的曲目总数 + 新发行」作为**活跃度代理**，
 *    **不是播放量**。发布时必须按代理指标披露，不得写成"播放量"。
 */
async function collectSpotify() {
  const token = await spotifyToken();
  const auth = { Authorization: `Bearer ${token}` };

  // ① 分家族的相关曲目总量（检索命中数，作为活跃度代理）
  const families = {};
  for (const [key, fam] of Object.entries(FAMILIES)) {
    families[key] = { label: fam.label, queries: {} };
    for (const q of fam.queries) {
      const body = await fetchJSON(
        `https://api.spotify.com/v1/search?type=track&limit=1&q=${encodeURIComponent(q)}`,
        { headers: auth }
      );
      // 只取 total，不拉具体曲目（省配额，且这里只需要规模）
      families[key].queries[q] = body?.tracks?.total ?? null;
    }
  }

  // ② 新发行（可作为"内容供给"的近似）—— 平台级，无法按流派拆
  const releases = await fetchJSON(
    "https://api.spotify.com/v1/browse/new-releases?limit=50",
    { headers: auth }
  );
  const newReleaseCount = releases?.albums?.items?.length ?? null;

  return {
    source: "Spotify Web API",
    endpoint: "search（分家族）/ browse",
    disclaimer:
      "检索命中数与新发行条目数均为**活跃度代理指标**，不是播放量；且 Spotify 的 genre 标签不精确，流派归属以 Beatport 为准",
    metrics: {
      families,
      newReleasesSampled: { value: newReleaseCount, note: "平台级，无法按流派拆分" },
    },
  };
}

/* ═════════════════════════ A1/A2 · Beatport ═══════════════════════ */

/**
 * ⚠️ 端点路径**未经验证** —— 请先到 api.beatport.com/v4/docs/ 确认，
 *    再启用本函数。当前默认不执行（见 main 中的 SKIP 说明）。
 */
async function beatportToken() {
  const id = process.env.BEATPORT_CLIENT_ID;
  const secret = process.env.BEATPORT_CLIENT_SECRET;
  if (!id || !secret) throw new Error("缺少 BEATPORT_CLIENT_ID / BEATPORT_CLIENT_SECRET");
  const basic = Buffer.from(`${id}:${secret}`).toString("base64");
  const body = await fetchJSON("https://api.beatport.com/v4/auth/o/token/", {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!body.access_token) throw new Error("未取得 access_token");
  return body.access_token;
}

async function collectBeatport() {
  const token = await beatportToken();
  const auth = { Authorization: `Bearer ${token}` };

  // A2 榜单换手率的数据来源：Top 100
  // ⚠️ 换手率需要**两期快照对比**，本脚本只取当期，换手率需累积两期后计算。
  const top = await fetchJSON("https://api.beatport.com/v4/catalog/tracks/?ordering=-publish_date&per_page=100", {
    headers: auth,
  });

  const items = top?.results || [];
  return {
    source: "Beatport API v4",
    endpoint: "catalog/tracks（按发布日期倒序，前 100）",
    warning: "端点路径未经验证，请对照官方文档确认后再启用",
    metrics: {
      publishedSample: items.length,
      sampleIds: items.slice(0, 100).map((t) => t.id).filter(Boolean),
      // 换手率 = 本期与上期 Top100 的差异比例，需两期快照
      turnoverRate: null,
      turnoverNote: "需累积两期快照后由合成步骤计算",
    },
  };
}

/* ═══════════════════════ 📄 人工录入通道 ══════════════════════════ */

/**
 * 有些高质量数据源没有 API（或抓取不现实），**不强行自动化**，
 * 而是登记来源与字段规范，由人工按期录入。
 * 这比写一个脆弱的爬虫更可靠，也更容易对外解释。
 */
/* ── 板块边界（与 INDUSTRY-INDEX.md §2.5 一致）──────────────────────
   本指数的对象是「**电子音乐（俱乐部文化）**」。
   下面这些平台属于**另一个行业** —— 「包厢 / 商务演出文化」：
   它们与电子音乐共用"DJ"这一职业称谓，但场景（KTV 包厢 / 商演 / 年会）、
   音乐形态（串烧 / 慢摇 / 车载 / 喊麦 / Bounce）、分发渠道都完全不同。

   🔴 **绝不计入电子音乐指数。** 若确要使用，只能作为**独立单列的对照板块**，
      且必须标注：站内自报、无开放 API、**第三方无法独立复核**。
   详见方法论 §2.5 与 §4.5。                                          */
const OUT_OF_SCOPE_SOURCES = [
  { name: "djuu.com（DJ呦呦音乐网）", segment: "包厢 / 商务演出", note: "不代表电子音乐；站内自报、不可独立复核" },
  { name: "172mix.com（172Mix 舞曲音乐网）", segment: "包厢 / 商务演出", note: "同上" },
  { name: "82dj.com（82DJ 舞曲网）", segment: "包厢 / 商务演出", note: "同上" },
  { name: "dj.net（DJ 音乐网）", segment: "包厢 / 商务演出", note: "同上" },
  { name: "172mixdj.com（DJ 舞曲 MV 网）", segment: "包厢 / 商务演出", note: "同上" },
];

const MANUAL_SOURCES = [
  {
    code: "C2",
    name: "夜场酒水与场地数量（英国）",
    source: "NTIA × NIQ《Night Time Economy Market Monitor》",
    url: "https://ntia.co.uk/",
    frequency: "季度",
    howTo: "下载季度 PDF，录入字段见下",
    fields: [
      "nightclub_count_change_pct       夜店数量变化 %",
      "bar_count_change_pct            酒吧数量变化 %",
      "channel_trends                 酒水品类趋势（themed/craft/cocktail/wine 的方向）",
      "jobs_lost                       岗位流失数",
      "market_size_gbp                 夜经济规模",
    ],
  },
  {
    code: "C1",
    name: "人均场内消费（全球）",
    source: "Live Nation Entertainment 季度财报 / 新闻稿",
    url: "https://news.livenationentertainment.com/",
    frequency: "季度",
    howTo: "从季度新闻稿中提取 on-site spending per fan 及相关表述",
    fields: [
      "onsite_spend_per_fan_change_pct  人均场内消费变化 %（原文表述）",
      "fan_count_millions              参与人次",
      "festival_onsite_trend           音乐节场内消费趋势",
    ],
  },
  {
    code: "B1",
    name: "演出市场（中国）",
    source: "中国演出行业协会《全国演出市场发展简报》",
    url: "http://www.chinacapa.cn/",
    frequency: "半年度",
    howTo: "简报网页/新闻稿录入",
    fields: [
      "box_office_cny_100m             票房收入（亿元）",
      "large_events_wan               5000 人以上大型演出场次（万场）",
      "yoy_pct                        同比 %",
    ],
    caveat: "⚠️ 口径为「不含娱乐场所演出」—— Livehouse / Club 不在覆盖内，报告中必须标注",
  },
  {
    code: "B2",
    name: "音乐节规模",
    source: "Pollstar / DJ Mag Top 100 Festivals",
    url: "https://www.pollstar.com/",
    frequency: "年度",
    howTo: "年度榜单录入",
    fields: ["festival_count", "avg_attendance", "yoy_pct"],
  },
];

/* ══════════════════════════════ 主流程 ═════════════════════════════ */

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const only = (args.find((a) => a.startsWith("--only=")) || "").split("=")[1] || null;

  const report = {
    generatedAt: nowISO(),
    methodology: "INDUSTRY-INDEX.md v0.1",
    note: "本文件只包含**采集到的原始数据**，不含指数合成结果。缺失项一律写入 error，不插值、不填默认值。",
    automated: {},
    manual: MANUAL_SOURCES,
  };

  const tasks = [
    { key: "spotify", code: "A3", enabled: !only || only === "spotify", fn: collectSpotify },
    {
      key: "beatport",
      code: "A1/A2",
      enabled: (!only || only === "beatport") && process.env.ENABLE_BEATPORT === "1",
      fn: collectBeatport,
    },
  ];

  for (const t of tasks) {
    if (!t.enabled) {
      report.automated[t.key] = {
        code: t.code,
        skipped: true,
        reason:
          t.key === "beatport"
            ? "默认关闭：端点路径未经验证。确认官方文档后设 ENABLE_BEATPORT=1"
            : "未被 --only 选中",
      };
      continue;
    }
    if (dryRun) {
      report.automated[t.key] = { code: t.code, dryRun: true };
      continue;
    }
    try {
      const data = await t.fn();
      report.automated[t.key] = { code: t.code, ok: true, fetchedAt: nowISO(), ...data };
      console.log(`✅ ${t.key}（${t.code}）采集成功`);
    } catch (e) {
      // 失败**不吞掉**：写入 error 字段，由人工决定如何处理
      report.automated[t.key] = { code: t.code, ok: false, fetchedAt: nowISO(), error: e.message };
      console.log(`❌ ${t.key}（${t.code}）失败：${e.message}`);
    }
  }

  const outRel = `data/index-sources-${today()}.json`;
  const outPath = path.join(ROOT, outRel);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));

  console.log();
  console.log(`已写入 ${outRel}（${(fs.statSync(outPath).size / 1024).toFixed(1)} KB）`);
  console.log(`人工录入源 ${MANUAL_SOURCES.length} 个 —— 字段规范见文件内 manual 段`);
  console.log();
  console.log("下一步：把本期与上期文件对照，运行指数合成（另行实现）");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
