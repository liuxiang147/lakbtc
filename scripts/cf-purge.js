/**
 * 清除 Cloudflare 缓存
 *
 * ── 为什么需要它 ─────────────────────────────────────────────────────
 * 本站走 Cloudflare，静态资源响应头是 `Cache-Control: public, max-age=604800`
 * —— 也就是**边缘节点会把文件缓存 7 天**。
 * 于是会出现这种最容易误判的情况：
 *     ✅ 本地已改、✅ dist 已改、✅ 源站文件已替换、✅ 页面自检也是新版
 *     ❌ 但访客拿到的仍是旧文件 —— 因为 CDN 从自己的缓存里回，根本没回源
 * 「部署成功」不等于「用户看到」。
 *
 * 典型场景：换了 logo 但引用路径没变，访客 7 天内看到的还是旧图。
 *
 * ── 用法 ─────────────────────────────────────────────────────────────
 *   node scripts/cf-purge.js                     清空整个站点缓存（推荐，最彻底）
 *   node scripts/cf-purge.js <url> [<url> ...]   只清指定 URL
 *
 * 例：
 *   node scripts/cf-purge.js
 *   node scripts/cf-purge.js https://lakbtc.com/assets/img/lak-logo.svg
 *
 * ── 凭据 ─────────────────────────────────────────────────────────────
 *   .env 里的 CF_API_TOKEN（与 scripts/cf-dns.js 同一套）
 *   ⚠️ 本脚本**绝不打印 token**，只打印结果。
 */
const path = require("path");

try {
  require("dotenv").config({ path: path.resolve(__dirname, "..", ".env") });
} catch (_) {
  /* dotenv 缺失时用系统环境变量 */
}

const ZONE = process.env.CF_ZONE || "lakbtc.com";
const API = "https://api.cloudflare.com/client/v4";
const TOKEN = process.env.CF_API_TOKEN;

if (!TOKEN) {
  console.error("缺少环境变量 CF_API_TOKEN。请确认 .env 里有这一项（本脚本不会打印它的值）。");
  process.exit(1);
}

async function req(pathname, method = "GET", body) {
  const res = await fetch(API + pathname, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

(async () => {
  console.log(`Zone : ${ZONE}`);

  const zone = await req(`/zones?name=${encodeURIComponent(ZONE)}`);
  if (!zone.success || !zone.result.length) {
    console.error("取不到 zone：", JSON.stringify(zone.errors || zone, null, 2));
    process.exit(1);
  }
  const zoneId = zone.result[0].id;
  console.log(`ZoneId : ${zoneId}`);

  const urls = process.argv.slice(2).filter((a) => /^https?:\/\//i.test(a));
  const payload = urls.length ? { files: urls } : { purge_everything: true };

  console.log(urls.length ? `清除 ${urls.length} 个 URL：` : "清除范围：整个 zone（purge_everything）");
  urls.forEach((u) => console.log("  " + u));

  const out = await req(`/zones/${zoneId}/purge_cache`, "POST", payload);
  if (!out.success) {
    console.error("❌ 清除失败：", JSON.stringify(out.errors || out, null, 2));
    process.exit(1);
  }
  console.log("✅ 已提交，Cloudflare 已接受清除请求");
  console.log("   （边缘生效通常几秒内；可用 `curl -I` 看 cf-cache-status 是否变 MISS）");
})();
