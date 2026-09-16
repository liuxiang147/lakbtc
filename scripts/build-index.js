#!/usr/bin/env node
/**
 * 行业指数 · 指标合成（v0.3 的第一批指标）
 *
 *   node scripts/build-index.js                          # 用最新的 beatport-charts-*.json
 *   node scripts/build-index.js --in=data/xxx.json       # 指定输入
 *
 * 输出：
 *   data/index-values-<本地日期>.json   指标值 + 可复核的中间量
 *
 * ══════════════════════ 本脚本只算两个指标 ══════════════════════
 *
 *  D1 · 集中度（Distribution / 分配层）
 *     定义：该流派内「Top 10% 厂牌（或艺人）所占的曲目份额」+ 分布的 Gini 系数
 *     为什么两个都给：Top10% 份额直观易懂，Gini 不依赖阈值、分布敏感，两者互补
 *     ⚠️ 口径声明：这里的份额基于**榜单在榜曲目数**，是「曝光集中度」，
 *        不是「销量集中度」（销量非公开数据）。方法论 §3 D1 已如此允许，
 *        但**发布时必须写明是榜单口径**，不得表述为销售份额。
 *
 *  A1 · 内容供给（Content / 内容层）
 *     定义（⚠️ 代理指标，非全量发行量）：
 *       Beatport 不公开「某流派期内新增曲目总数」。可得的只有榜单曲目的发布日期。
 *       因此本指标测量的是「**榜单新鲜度**」：
 *         · freshShare30d  榜单中发布时间 ≤30 天的曲目占比
 *         · freshShare90d  同上前提 ≤90 天
 *         · medianAgeDays  榜单曲目发布时间的**中位数**（天，越小越新）
 *     解释：榜单被新作品占据的比例越高 → 该流派的内容供给越活跃。
 *     ⚠️ 这是**代理指标**，发布时必须如此标注，不得写成「新发行量」。
 *
 *  ❌ 本期不计算（需两期数据才能对比）
 *     A2 榜单换手率、D3 榜单固化度
 * ═══════════════════════════════════════════════════════════════
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const DATA_DIR = path.join(ROOT, "data");

const nowISO = () => new Date().toISOString();
const localDate = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/* ───────────────────────────── 统计工具 ───────────────────────────── */

const sum = (a) => a.reduce((s, v) => s + v, 0);

/** Top X% 份额：把分布按数量降序排列，取前 ceil(n·p) 个个体，算其占总量的比例 */
function topShare(values, p = 0.1) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => b - a);
  const k = Math.max(1, Math.ceil(sorted.length * p));
  const total = sum(sorted);
  if (total <= 0) return null;
  return sum(sorted.slice(0, k)) / total;
}

/**
 * Gini 系数（离散样本）
 *   G = (2 · Σ i·x_i) / (n · Σ x_i) − (n+1)/n     （x 升序，i 从 1 起）
 * 取值 0–1：0 = 完全均等，越大越集中
 */
function gini(values) {
  const xs = values.filter((v) => v > 0).sort((a, b) => a - b);
  const n = xs.length;
  if (n === 0) return null;
  const total = sum(xs);
  if (total <= 0) return null;
  const weighted = sum(xs.map((x, i) => (i + 1) * x));
  return (2 * weighted) / (n * total) - (n + 1) / n;
}

/** 把「对象计数表」转成数值数组（只取数量，用于算分布） */
const counts = (obj) => Object.values(obj).filter((v) => v > 0);

/* ───────────────────────── 单个流派的计算 ───────────────────────── */

function computeGenre(name, entry, asOf) {
  const tracks = entry.tracks || [];
  if (!tracks.length) return { name, id: entry.id, error: "无曲目数据" };

  // 厂牌 / 艺人计数
  const labels = {};
  const artists = {};
  const agesDays = [];

  for (const t of tracks) {
    if (t.label) labels[t.label] = (labels[t.label] || 0) + 1;
    for (const a of t.artists || []) artists[a] = (artists[a] || 0) + 1;

    if (t.publishDate) {
      const d = new Date(t.publishDate);
      if (!Number.isNaN(d.getTime())) {
        agesDays.push(Math.max(0, Math.round((asOf - d) / 86400000)));
      }
    }
  }

  agesDays.sort((a, b) => a - b);
  const medianAge = agesDays.length ? agesDays[Math.floor(agesDays.length / 2)] : null;
  const share = (arr, days) => (arr.length ? arr.filter((d) => d <= days).length / arr.length : null);

  return {
    name,
    id: entry.id,
    tracks: tracks.length,
    labels: Object.keys(labels).length,
    artists: Object.keys(artists).length,

    // D1 · 集中度
    D1: {
      labelTop10Share: round4(topShare(counts(labels), 0.1)),
      labelTop1pctShare: round4(topShare(counts(labels), 0.01)),
      labelGini: round4(gini(counts(labels))),
      artistTop10Share: round4(topShare(counts(artists), 0.1)),
      artistGini: round4(gini(counts(artists))),
      topLabels: Object.entries(labels).sort((a, b) => b[1] - a[1]).slice(0, 5),
      topArtists: Object.entries(artists).sort((a, b) => b[1] - a[1]).slice(0, 5),
    },

    // A1 · 内容供给（代理：榜单新鲜度）
    A1: {
      dated: agesDays.length,
      medianAgeDays: medianAge,
      freshShare30d: round4(share(agesDays, 30)),
      freshShare90d: round4(share(agesDays, 90)),
      freshShare180d: round4(share(agesDays, 180)),
    },
  };
}

const round4 = (v) => (v == null || Number.isNaN(v) ? null : Math.round(v * 10000) / 10000);

/** 家族级汇总：对成员流派取「按曲目数加权平均」，缺失值不计入权重 */
function aggregateFamily(famKey, label, genreResults) {
  const ok = genreResults.filter((g) => g.tracks);
  if (!ok.length) return { family: famKey, label, error: "无可用流派" };

  const wavg = (pick) => {
    let num = 0;
    let den = 0;
    for (const g of ok) {
      const v = pick(g);
      if (v == null) continue;
      num += v * g.tracks;
      den += g.tracks;
    }
    return den ? round4(num / den) : null;
  };
  const wmed = (pick) => {
    const pairs = ok
      .map((g) => [pick(g), g.tracks])
      .filter(([v]) => v != null)
      .sort((a, b) => a[0] - b[0]);
    if (!pairs.length) return null;
    const totalW = sum(pairs.map((p) => p[1]));
    let acc = 0;
    for (const [v, w] of pairs) {
      acc += w;
      if (acc >= totalW / 2) return v;
    }
    return pairs[pairs.length - 1][0];
  };

  return {
    family: famKey,
    label,
    genres: ok.length,
    tracks: sum(ok.map((g) => g.tracks)),
    D1: {
      labelTop10Share: wavg((g) => g.D1.labelTop10Share),
      labelGini: wavg((g) => g.D1.labelGini),
      artistTop10Share: wavg((g) => g.D1.artistTop10Share),
      artistGini: wavg((g) => g.D1.artistGini),
    },
    A1: {
      medianAgeDays: wmed((g) => g.A1.medianAgeDays),
      freshShare30d: wavg((g) => g.A1.freshShare30d),
      freshShare90d: wavg((g) => g.A1.freshShare90d),
    },
  };
}

/* ────────────────────────────── 报表 ────────────────────────────── */

const pct = (v) => (v == null ? "—" : (v * 100).toFixed(1) + "%");
const num = (v) => (v == null ? "—" : String(v));

function printReport(out) {
  const L = (s, n) => String(s).padEnd(n);
  const R = (s, n) => String(s).padStart(n);

  console.log("\n" + "═".repeat(104));
  console.log(" 娱乐 / 电子音乐行业景气指数 · 第一批指标（D1 集中度 / A1 内容供给）");
  console.log(" 数据源：" + out.sourceFile + "   生成于 " + out.generatedAt);
  console.log("═".repeat(104));

  console.log("\n【家族级】");
  console.log(
    " " + L("家族", 14) + R("曲目", 6) + R("流派", 6) +
    "  │ " + L("D1 厂牌Top10%", 15) + R("厂牌Gini", 10) + R("艺人Top10%", 11) +
    "  │ " + L("A1 中位年龄", 12) + R("30天内占比", 11)
  );
  console.log(" " + "─".repeat(100));

  for (const f of out.families) {
    if (f.error) {
      console.log(" " + L(f.label || f.family, 14) + "  " + f.error);
      continue;
    }
    console.log(
      " " + L(f.label, 14) + R(f.tracks, 6) + R(f.genres, 6) +
      "  │ " + L(pct(f.D1.labelTop10Share), 15) + R(num(f.D1.labelGini), 10) + R(pct(f.D1.artistTop10Share), 11) +
      "  │ " + L(num(f.A1.medianAgeDays) + " 天", 12) + R(pct(f.A1.freshShare30d), 11)
    );
  }

  const allTracks = sum(out.families.filter((f) => f.tracks).map((f) => f.tracks));
  console.log(" " + "─".repeat(100));
  console.log(" " + L("合计", 14) + R(allTracks, 6));

  console.log("\n【流派级 · 按厂牌集中度降序】");
  const byGenre = out.genres.filter((g) => g.tracks).sort((a, b) => b.D1.labelTop10Share - a.D1.labelTop10Share);
  console.log(
    " " + L("流派", 34) + R("曲目", 6) + R("厂牌", 6) +
    R("Top10%份额", 12) + R("Gini", 8) + R("中位年龄", 10) + R("30天内", 9) + "   头部厂牌"
  );
  console.log(" " + "─".repeat(100));
  for (const g of byGenre) {
    console.log(
      " " + L(g.name.slice(0, 33), 34) + R(g.tracks, 6) + R(g.labels, 6) +
      R(pct(g.D1.labelTop10Share), 12) + R(num(g.D1.labelGini), 8) +
      R(num(g.A1.medianAgeDays) + "天", 10) + R(pct(g.A1.freshShare30d), 9) +
      "   " + (g.D1.topLabels[0] ? `${g.D1.topLabels[0][0].slice(0, 24)}(${g.D1.topLabels[0][1]})` : "—")
    );
  }
}

/* ────────────────────────────── 主流程 ────────────────────────────── */

function latestChartsFile() {
  if (!fs.existsSync(DATA_DIR)) throw new Error("data/ 目录不存在");
  const files = fs
    .readdirSync(DATA_DIR)
    .filter((f) => f.startsWith("beatport-charts-") && f.endsWith(".json"))
    .sort();
  if (!files.length) throw new Error("未找到 data/beatport-charts-*.json，请先运行 npm run index:beatport");
  return path.join(DATA_DIR, files[files.length - 1]);
}

async function main() {
  const arg = process.argv.find((a) => a.startsWith("--in="));
  const inPath = arg ? path.join(ROOT, arg.split("=")[1]) : latestChartsFile();
  const charts = JSON.parse(fs.readFileSync(inPath, "utf8"));

  const asOf = new Date(charts.fetchedAt || Date.now());
  const familyLabels = {
    techno: "Techno",
    house: "House",
    trance: "Trance / Psy",
    bass: "Bass",
    hard: "Hard",
    discoIndie: "Disco / Indie",
    other: "Electronic / 其他",
  };

  console.log(`读取 ${path.relative(ROOT, inPath)}（时点 ${asOf.toISOString()}）`);

  const genres = [];
  const families = [];

  for (const [famKey, genresMap] of Object.entries(charts.charts || {})) {
    const results = [];
    for (const [genreName, entry] of Object.entries(genresMap)) {
      const r = computeGenre(genreName, entry, asOf);
      genres.push(r);
      if (r.tracks) results.push(r);
    }
    families.push(aggregateFamily(famKey, familyLabels[famKey] || famKey, results));
  }

  const out = {
    methodology: "INDUSTRY-INDEX.md v0.3 §3（D1 / A1）· §4.2（家族加权）",
    generatedAt: nowISO(),
    sourceFile: path.relative(ROOT, inPath).replace(/\\/g, "/"),
    sourceFetchedAt: charts.fetchedAt || null,
    asOf: asOf.toISOString(),

    notes: [
      "D1 口径：基于**榜单在榜曲目数**，是「曝光集中度」，不是「销量集中度」（销量非公开数据）。发布时须写明。",
      "A1 口径：Beatport 不公开各流派期内新增曲目总数；本指标测量的是「**榜单新鲜度**」（榜单曲目的发布日期分布）。**属代理指标**，发布时不得写成「新发行量」。",
      "本期未计算 A2（榜单换手率）与 D3（榜单固化度）—— 两者都需要两期快照对比。",
      "家族级数值为成员流派按曲目数加权平均；中位年龄取加权中位数。缺失值不计入权重，不做插值。",
    ],

    families,
    genres,
  };

  const outRel = `data/index-values-${localDate()}.json`;
  const outPath = path.join(ROOT, outRel);
  const body = JSON.stringify(out, null, 2);
  fs.writeFileSync(outPath, body);

  // 同时写一份**固定文件名**的副本供前端读取。
  // 页面不能写死带日期的文件名，否则每期都要改代码；而每期归档文件仍然按日期保留。
  fs.writeFileSync(path.join(DATA_DIR, "index-latest.json"), body);

  printReport(out);

  console.log("\n" + "═".repeat(104));
  console.log(`已写入 ${outRel}（${(fs.statSync(outPath).size / 1024).toFixed(1)} KB）`);
  console.log("说明：本文件含全部中间量（Top 厂牌/艺人清单、分布计数），第三方可据此独立重算。");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
