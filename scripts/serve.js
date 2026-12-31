/**
 * 零依赖本地静态服务器 —— 用来在**部署之前**预览改动
 *
 * 用法：node scripts/serve.js [端口]        默认 8899
 *       node scripts/serve.js 9001 dist    只服务 dist 目录
 *
 * ── 为什么需要它 ─────────────────────────────────────────────────────
 * 1. playwright 明确拒绝 `file:` 协议（Access to "file:" protocol is blocked），
 *    所以本地文件没法直接渲染成截图 —— 以前只能"先部署再截图验证"，
 *    结果是**未经确认的改动直接上了线**。这是明确的流程错误。
 * 2. `assets/js/*.js` 是 ES module，`file:` 打开还会被 CORS 拦住，根本跑不起来。
 *
 * 有了它：改完 → 本地起了看 → 截图给用户确认 → 用户点头 → 才部署。
 *
 * ── 安全边界 ─────────────────────────────────────────────────────────
 * ⚠️ 只绑定 127.0.0.1（不对外），并且**只服务指定目录内的文件**：
 *    路径会做规范化并强制校验仍在根目录下，避免 `../` 穿越读到 .env。
 * ⚠️ 默认根目录是**项目根**，不是 dist —— 因为要预览的往往是尚未构建的源文件。
 *    但项目根含 `.env`，故上面那道穿越校验不是可选项。
 */
const http = require("http");
const fs = require("fs");
const path = require("path");

const port = Number(process.argv[2] || 8899);
const rootArg = process.argv[3] || ".";
const ROOT = path.resolve(__dirname, "..", rootArg);

/** 绝不允许被读到的文件（即便路径穿越被绕过也再挡一层） */
const DENY = [/^\.env/i, /\.pem$/i, /\.key$/i, /^id_rsa/i, /credentials/i, /\.cf-/i];

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".pdf": "application/pdf",
  ".md": "text/plain; charset=utf-8",
  ".zip": "application/zip",
};

const server = http.createServer((req, res) => {
  let urlPath;
  try {
    urlPath = decodeURIComponent((req.url || "/").split("?")[0].split("#")[0]);
  } catch {
    res.writeHead(400).end("bad url");
    return;
  }

  let rel = urlPath === "/" ? "/index.html" : urlPath;
  const target = path.resolve(ROOT, "." + rel);

  // 🔴 目录穿越校验：必须仍在 ROOT 之内
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) {
    res.writeHead(403).end("forbidden");
    return;
  }
  const base = path.basename(target);
  if (DENY.some((re) => re.test(base))) {
    res.writeHead(403).end("forbidden");
    return;
  }

  fs.stat(target, (err, st) => {
    if (!err && st.isDirectory()) {
      const indexFile = path.join(target, "index.html");
      if (indexFile.startsWith(ROOT + path.sep) && fs.existsSync(indexFile)) {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store, no-cache, must-revalidate",
          "Access-Control-Allow-Origin": "*",
        });
        fs.createReadStream(indexFile).pipe(res);
        return;
      }
    }
    if (err || !st.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("404 " + rel);
      return;
    }
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(target).toLowerCase()] || "application/octet-stream",
      // 本地预览一律不缓存，避免"改了没生效"的假象
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Access-Control-Allow-Origin": "*",
    });
    fs.createReadStream(target).pipe(res);
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`本地预览已启动（仅本机可访问，不对外）`);
  console.log(`  根目录 : ${ROOT}`);
  console.log(`  地址   : http://127.0.0.1:${port}/`);
  console.log(`  提示   : 预览 logo -> http://127.0.0.1:${port}/assets/img/lak-logo.svg`);
  console.log(`  停掉   : 结束 node 进程，或直接关掉本终端`);
});
