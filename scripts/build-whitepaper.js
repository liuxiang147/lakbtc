#!/usr/bin/env node
/**
 * 把根目录的若干 Markdown 文档渲染为官网风格页面
 *
 *   node scripts/build-whitepaper.js
 *   → whitepaper.html / whitepaper-en.html / onchain-activity.html
 *     / contract-review.html / industry-index.html
 *
 * 说明：marked 默认不生成标题 id，这里手工补上，保证文档内目录锚点可用。
 * 表格统一包进 .table-wrap，窄屏可横向滚动而不撑破版面。
 */
const fs = require("fs");
const path = require("path");
const { marked } = require("marked");

const ROOT = path.join(__dirname, "..");

const slugify = (text) =>
  text
    .replace(/<[^>]+>/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "");

const NAV = (home, link, homeLabel, linkLabel) => `
<header class="nav">
  <div class="nav-inner">
    <a class="brand" href="${home}">
      <img src="assets/img/lak-logo.svg" alt="LAK" class="logo" />
      <div>
        <strong>LAK</strong>
        <em>LAKBTC.COM · Entertainment / Electronic Music / Club</em>
      </div>
    </a>
    <nav>
      <a href="${home}#econ">Tokenomics</a>
      <a href="${home}#eco">Ecosystem</a>
      <a href="board.html">实时看板</a>
      <a href="pool.html">流动性池</a>
      ${link === "industry-index.html" ? "" : '<a href="industry-index.html">行业指数</a>'}
      <a class="on" href="${link}">${linkLabel}</a>
    </nav>
    <a class="btn btn-primary" href="${home}">${homeLabel}</a>
  </div>
</header>`;

function render(mdFile, outFile, meta) {
  const src = path.join(ROOT, mdFile);
  if (!fs.existsSync(src)) {
    console.log(`跳过 ${mdFile}（不存在）`);
    return;
  }

  const md = fs.readFileSync(src, "utf8");
  let html = marked.parse(md, { gfm: true });

  // 给 h2~h4 补 id，供文档内目录跳转
  html = html.replace(/<h([2-4])>([\s\S]*?)<\/h\1>/g, (m, lvl, inner) => {
    const id = slugify(inner);
    return id ? `<h${lvl} id="${id}">${inner}</h${lvl}>` : m;
  });

  // 宽表格可横向滚动
  html = html
    .replace(/<table>/g, '<div class="table-wrap"><table>')
    .replace(/<\/table>/g, "</table></div>");

  const page = `<!DOCTYPE html>
<html lang="${meta.lang}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${meta.title}</title>
<meta name="description" content="${meta.description}" />
<link rel="icon" href="assets/img/lak-logo.svg" />
<link rel="stylesheet" href="assets/css/style.css?v=3" />
<link rel="stylesheet" href="assets/css/doc.css?v=2" />
</head>
<body class="doc-page">

<div class="notice"><span><b>${meta.badgeTitle}</b> · ${meta.badgeText}</span></div>
${NAV(meta.home, outFile, meta.homeLabel, meta.linkLabel)}

<main class="doc">
  <article class="doc-body">
${html}
  </article>
  <p class="doc-foot">${meta.footer}</p>
</main>

<footer class="doc-footer">
  <div class="footer-inner">
    <div>
      <div class="footer-brand">
        <img src="assets/img/lak-logo.svg" alt="LAK" class="logo" />
        <strong>LAK</strong>
      </div>
      <p style="color:var(--muted);font-size:14.5px;margin:0">${meta.footer}</p>
    </div>
    <div>
      <h4>Documents</h4>
      <ul>
        <li><a href="whitepaper.html">白皮书</a></li>
        <li><a href="whitepaper-en.html">Whitepaper (EN)</a></li>
        <li><a href="industry-index.html">行业指数方法论</a></li>
        <li><a href="onchain-activity.html">链上活动</a></li>
        <li><a href="contract-review.html">合约审查</a></li>
        <li><a href="index.html">首页</a></li>
      </ul>
    </div>
  </div>
  <div class="footer-copy">LAK © 2026 · MIT License · LAKBTC.com</div>
</footer>

</body>
</html>
`;

  fs.writeFileSync(path.join(ROOT, outFile), page);
  console.log(`${outFile} ← ${mdFile}（${(page.length / 1024).toFixed(1)} KB）`);
}

const zh = {
  lang: "zh-CN",
  title: "LAK 白皮书 · 全球娱乐与电子音乐生态代币 · LAKBTC.com",
  description:
    "LAK 白皮书：面向全球娱乐、电子音乐与 Club 场景的去中心化实用型代币。恒定硬顶 21,000,000、行情联动销毁、多链发行（EVM / Solana / BRC-20）、七角色权限治理与多签。",
  badgeTitle: "LAK 白皮书 v1.0 草案",
  badgeText: "恒定硬顶 21,000,000 · 多链发行 · 源码开源可验证",
  linkLabel: "白皮书",
  homeLabel: "返回首页",
  home: "index.html",
  footer: "本文档不构成投资建议、证券要约或收益承诺；请遵守所在司法辖区法律法规。",
};

const en = {
  lang: "en",
  title: "LAK Whitepaper · Entertainment & Electronic Music Ecosystem Token · LAKBTC.com",
  description:
    "LAK whitepaper: a decentralized utility token for the global entertainment, electronic music and club ecosystem. Fixed cap of 21,000,000, market-linked burn, multi-chain issuance (EVM / Solana / BRC-20) and multi-role governance.",
  badgeTitle: "LAK Whitepaper v1.0 Draft",
  badgeText: "Fixed cap 21,000,000 · Multi-chain · Open-source and verifiable",
  linkLabel: "Whitepaper EN",
  homeLabel: "Home",
  home: "index.html",
  footer:
    "This document is not investment advice, an offer of securities, or a promise of returns. Comply with the laws of your jurisdiction.",
};

render("WHITEPAPER.md", "whitepaper.html", zh);
render("WHITEPAPER.en.md", "whitepaper-en.html", en);

/* 链上活动总览 —— 对外透明度的核心材料，复用同一套文档排版 */
const onchain = {
  lang: "zh-CN",
  title: "LAK 链上活动总览 · 全部转账与治理记录 · LAKBTC.com",
  description:
    "LAK 链上活动事实说明：代币转账全记录、多签治理操作、持仓与流动性储备现状。全部数据来自链上实时读取，可逐笔独立复核。",
  badgeTitle: "链上活动总览",
  badgeText: "数据来自链上实时读取 · 可逐笔独立复核",
  linkLabel: "链上活动",
  homeLabel: "返回首页",
  home: "index.html",
  footer: "事实说明，不构成投资建议、证券要约或收益承诺；测试网数据无市场价值。",
};

render("ONCHAIN-ACTIVITY.md", "onchain-activity.html", onchain);

/* 合约审查报告 —— 主动披露合约行为与已知边界，供开发者与尽调方查阅 */
const review = {
  lang: "zh-CN",
  title: "LAK 合约审查报告 · 架构、权限与已知边界 · LAKBTC.com",
  description:
    "LAK 合约的开发者导向审查报告：架构与继承、参与者与可执行动作、资产流向、特权控制、观察到的风险点与不确定性。不是安全审计。",
  badgeTitle: "合约审查报告",
  badgeText: "开发者导向的行为说明 · 不是安全审计 · 主动披露已知边界",
  linkLabel: "合约审查",
  homeLabel: "返回首页",
  home: "index.html",
  footer: "本文为开发者导向的合约行为说明，不构成安全审计、安全认证或投资建议。",
};

render("CONTRACT-REVIEW.md", "contract-review.html", review);

/* 行业指数方法论 —— 纯数据产品，与代币解耦，可自由引用与复核 */
const indexDoc = {
  lang: "zh-CN",
  title: "娱乐 / 电子音乐行业景气指数 · 方法论 v0.1 · LAKBTC.com",
  description:
    "娱乐与电子音乐行业景气指数的公开方法论：四层指标框架（内容 / 活动 / 消费 / 分配）、数据源清单、计算公式与权重、地域与合规边界、发布与复核方式。指数不挂钩任何代币。",
  badgeTitle: "行业指数方法论 v0.1",
  badgeText: "四层框架 · 数据源与权重全公开 · 不挂钩任何代币 · 可自由引用",
  linkLabel: "行业指数",
  homeLabel: "返回首页",
  home: "index.html",
  footer: "本文档是统计方法论，不是金融产品说明书，不构成投资建议或收益承诺；指数不挂钩任何代币。",
};

render("INDUSTRY-INDEX.md", "industry-index.html", indexDoc);
