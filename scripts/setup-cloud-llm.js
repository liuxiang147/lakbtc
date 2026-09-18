/**
 * 给 OpenClaw 接入「云端 LLM」（OpenAI 兼容 API）
 *
 * ── 🔴 为什么要有这个脚本，而不是让助手直接在对话里配 ──────────────────
 *   API key 是凭据，**不该出现在聊天记录里**（记录会留存、也可能被同步）。
 *   所以本脚本只从**环境变量**读 key：key 不进对话、不进命令参数、不进 git。
 *
 * ── 用法 ──────────────────────────────────────────────────────────────
 *   # ① 先在自己终端里设一次（不会进任何记录）
 *   $env:LAK_LLM_KEY="你的key"
 *
 *   # ② 再跑本脚本
 *   node scripts/setup-cloud-llm.js --provider zhipu
 *   node scripts/setup-cloud-llm.js --provider silicon
 *   node scripts/setup-cloud-llm.js --provider custom --base-url https://... --model xxx
 *
 *   # 只看会写什么，不落盘
 *   node scripts/setup-cloud-llm.js --provider zhipu --dry
 *
 * ── 支持的服务 ────────────────────────────────────────────────────────
 *   zhipu    智谱 AI   https://open.bigmodel.cn/
 *            glm-4.7-flash **完全免费**、200K 上下文（本脚本默认用它）
 *   silicon  硅基流动  https://cloud.siliconflow.cn/
 *            注册送额度，有多个免费模型
 *   custom   任意 OpenAI 兼容端点
 *
 * ── 安全与可回滚 ──────────────────────────────────────────────────────
 *   - 写入前**先备份** ~/.openclaw/openclaw.json → openclaw.json.bak-<时间戳>
 *   - 只新增 models.providers.<id>，**不动** gateway / agents / plugins 等已有段
 *   - 已配好的本地 Ollama 会被保留（作为兜底），只是新增一个可选 provider
 *   - key 只写进配置文件（本机用户目录），不打印、不回显
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

/* ------------------------------ 参数解析 ------------------------------ */

const argv = process.argv.slice(2);
const arg = (name, def) => {
  const i = argv.indexOf("--" + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};
const has = (name) => argv.includes("--" + name);

const PROVIDER = arg("provider", "zhipu");
const DRY = has("dry");

/** 各家的默认接入参数。api 字段用 OpenClaw 的 provider 协议名 */
const PRESETS = {
  zhipu: {
    label: "智谱 AI（GLM）",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-4.7-flash",
    api: "openai-completions",
    signup: "https://open.bigmodel.cn/",
    note: "glm-4.7-flash 完全免费、200K 上下文",
  },
  silicon: {
    label: "硅基流动（SiliconFlow）",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "Qwen/Qwen3-8B",
    api: "openai-completions",
    signup: "https://cloud.siliconflow.cn/",
    note: "注册送额度，多个免费模型可选",
  },
  custom: {
    label: "自定义 OpenAI 兼容端点",
    baseUrl: arg("base-url", ""),
    model: arg("model", ""),
    api: arg("api", "openai-completions"),
    signup: "",
    note: "",
  },
};

const P = PRESETS[PROVIDER];
if (!P) {
  console.error(`❌ 未知 provider：${PROVIDER}（可选：zhipu / silicon / custom）`);
  process.exit(1);
}

/* -------------------------------- 取 key -------------------------------- */

const KEY = process.env.LAK_LLM_KEY || "";

if (!KEY) {
  console.error("❌ 没读到 LAK_LLM_KEY");
  console.error("");
  console.error("  请在自己终端里先设一次（key 不会进对话或命令参数）：");
  console.error('    $env:LAK_LLM_KEY="你的key"');
  console.error(`    node scripts/setup-cloud-llm.js --provider ${PROVIDER}`);
  console.error("");
  console.error(`  还没有 key？在这里注册：${P.signup}  ${P.note}`);
  process.exit(1);
}

const CFG = path.join(os.homedir(), ".openclaw", "openclaw.json");
if (!fs.existsSync(CFG)) {
  console.error(`❌ 找不到配置：${CFG}（OpenClaw 还没初始化？先跑 openclaw doctor）`);
  process.exit(1);
}

/* ------------------------------- 合成配置 ------------------------------- */

const cfg = JSON.parse(fs.readFileSync(CFG, "utf8"));
cfg.models = cfg.models || {};
cfg.models.providers = cfg.models.providers || {};

const entry = {
  baseUrl: P.baseUrl,
  apiKey: KEY,
  api: P.api,
  timeoutSeconds: 120,
  models: [{ id: P.model, name: P.model, input: ["text"] }],
};
cfg.models.providers[PROVIDER] = entry;

const modelRef = `${PROVIDER}/${P.model}`;

console.log("=".repeat(70));
console.log(`  接入云端 LLM：${P.label}`);
console.log("=".repeat(70));
console.log(`  provider    ${PROVIDER}`);
console.log(`  baseUrl     ${P.baseUrl}${P.baseUrl.endsWith("/v1") || P.baseUrl.includes("/v4") ? "" : "  ⚠️ 结尾可能缺 /v1 或 /v4，若验证失败请用 --base-url 指定"}`);
console.log(`  model       ${P.model}`);
console.log(`  api 协议    ${P.api}`);
console.log(`  apiKey      ${KEY.slice(0, 4)}…${KEY.slice(-4)}（只显示首尾 4 位）`);
console.log(`  配置文件    ${CFG}`);
console.log("");

if (DRY) {
  console.log("  [--dry] 不落盘。将会写入的 provider 段：");
  console.log(JSON.stringify({ [PROVIDER]: { ...entry, apiKey: "***" } }, null, 2));
  process.exit(0);
}

/* --------------------------- 备份 + 写回 + 验证 --------------------------- */

const bak = CFG + ".bak-" + Date.now();
fs.copyFileSync(CFG, bak);
console.log(`  ✅ 已备份原配置 → ${path.basename(bak)}`);

fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2) + "\n", "utf8");
console.log(`  ✅ 已写入 models.providers.${PROVIDER}`);

// 设为默认模型（子进程读同一份配置）
const set = spawnSync("openclaw", ["models", "set", modelRef], { encoding: "utf8", shell: true });
const setOut = (set.stdout || "") + (set.stderr || "");
console.log(
  setOut.includes(modelRef) ? `  ✅ 默认模型已设为 ${modelRef}` : `  ⚠️ 设默认模型输出异常：${setOut.trim().split("\n").slice(-2).join(" / ")}`
);

// 真正跑一次，确认 key 有效、端点通、模型在
console.log("");
console.log("  正在验证（会真实调用一次云端 API）…");
const test = spawnSync(
  "openclaw",
  ["infer", "model", "run", "--model", modelRef, "--prompt", "Reply with exactly: pong", "--json"],
  { encoding: "utf8", shell: true }
);
const out = (test.stdout || "") + (test.stderr || "");

if (/"ok"\s*:\s*true/.test(out)) {
  const text = (out.match(/"text"\s*:\s*"([^"]*)"/) || [])[1] || "";
  console.log(`  ✅ 验证通过，模型回复：${JSON.stringify(text)}`);
  console.log("");
  console.log("  现在可以用了：");
  console.log(`    openclaw infer model run --model ${modelRef} --prompt "你好"`);
  console.log("  想切回本地模型：");
  console.log("    openclaw models set ollama/qwen2.5:3b");
} else {
  console.log("  ❌ 验证未通过。原始输出：");
  console.log(out.trim().split("\n").slice(-10).map((l) => "     " + l).join("\n"));
  console.log("");
  console.log("  常见原因：");
  console.log("    ① key 无效 / 未实名 / 免费模型未开通 → 去控制台确认");
  console.log("    ② baseUrl 不对（有的要带 /v1，有的要带 /v4）→ 用 --base-url 覆盖");
  console.log("    ③ api 协议名不对 → 用 --api 覆盖（如 openai-responses）");
  console.log("");
  console.log(`  想回滚：copy "${bak}" "${CFG}"`);
  process.exit(2);
}
