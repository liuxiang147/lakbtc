#!/usr/bin/env node
/**
 * Cloudflare DNS 通用管理（默认 zone: lakbtc.com）
 *
 * 用法：
 *   $env:CF_API_TOKEN = "<token>"          # 或从 .env 注入
 *   node scripts/cf-dns.js list [TXT]                  # 列出记录，可按类型过滤
 *   node scripts/cf-dns.js add    --type TXT --name _dmarc --content "v=DMARC1; ..."
 *   node scripts/cf-dns.js update --id <recordId> --content "..." [--ttl 1] [--proxied false]
 *   node scripts/cf-dns.js delete --id <recordId>
 *
 * 说明：
 *   - --name 只写短名（如 _dmarc / www）会自动补上 zone 后缀。
 *   - --proxied 仅对 A / AAAA / CNAME 有意义，TXT / MX 会忽略。
 *   - 需要的 Token 权限：Zone → DNS → Edit，资源范围限定 lakbtc.com。
 */

// 优先读项目根目录的 .env（已被 .gitignore 忽略），便于本地免手输
try {
  require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });
} catch (_) { /* dotenv 缺失时忽略，继续用系统环境变量 */ }

const ZONE = process.env.CF_ZONE || 'lakbtc.com';
const api = 'https://api.cloudflare.com/client/v4';
const token = process.env.CF_API_TOKEN;
if (!token) {
  console.error('缺少环境变量 CF_API_TOKEN，例如： $env:CF_API_TOKEN = "..."');
  process.exit(1);
}

const req = (path, method, body) =>
  fetch(api + path, {
    method: method || 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }).then((r) => r.json());

const argv = process.argv.slice(2);
const cmd = (argv[0] || '').toLowerCase();
const flags = {};
for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) {
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) flags[key] = true;
    else { flags[key] = next; i++; }
  } else if (!flags._) {
    flags._ = a; // 位置参数，如 list 的类型过滤
  }
}

const fqdn = (n) => (!n ? n : n.endsWith(ZONE) ? n : n + '.' + ZONE);
const fail = (msg) => { console.error('失败: ' + msg); process.exit(1); };
const dump = (res) => JSON.stringify(res.errors || res.result);

(async () => {
  const zone = await req('/zones?name=' + ZONE);
  if (!zone.success || !zone.result.length) fail('取不到 zone ' + ZONE + ' -> ' + dump(zone));
  const zoneId = zone.result[0].id;

  if (cmd === 'list') {
    const list = await req(`/zones/${zoneId}/dns_records?per_page=200`);
    if (!list.success) fail(dump(list));
    const filter = typeof flags._ === 'string' ? flags._.toUpperCase() : null;
    const rows = list.result
      .filter((r) => !filter || r.type === filter)
      .sort((a, b) => (a.name + a.type).localeCompare(b.name + b.type));
    rows.forEach((r) => {
      console.log(
        [r.type.padEnd(6), r.name.padEnd(30), String(r.content).slice(0, 80).padEnd(82),
         'ttl=' + r.ttl, 'proxy=' + r.proxied, 'id=' + r.id].join(' ')
      );
    });
    console.log('total: ' + rows.length);
    return;
  }

  if (cmd === 'add') {
    if (!flags.type || !flags.name || flags.content === undefined) {
      fail('add 需要 --type / --name / --content');
    }
    const type = String(flags.type).toUpperCase();
    const body = {
      type,
      name: fqdn(flags.name),
      content: String(flags.content),
      ttl: flags.ttl ? Number(flags.ttl) : 1,
    };
    if (['A', 'AAAA', 'CNAME'].includes(type)) {
      body.proxied = flags.proxied === undefined ? true : flags.proxied !== 'false';
    }
    const res = await req(`/zones/${zoneId}/dns_records`, 'POST', body);
    console.log(`${type} ${body.name} -> ${body.content} (CREATE) : ${res.success}`);
    if (!res.success) fail(dump(res));
    console.log('新的 id: ' + res.result.id);
    return;
  }

  if (cmd === 'update') {
    if (!flags.id) fail('update 需要 --id');
    const body = {};
    if (flags.content !== undefined) body.content = String(flags.content);
    if (flags.name !== undefined) body.name = fqdn(flags.name);
    if (flags.type !== undefined) body.type = String(flags.type).toUpperCase();
    if (flags.ttl !== undefined) body.ttl = Number(flags.ttl);
    if (flags.proxied !== undefined) body.proxied = flags.proxied !== 'false';
    if (!Object.keys(body).length) fail('update 至少要指定一个要改的字段');
    const res = await req(`/zones/${zoneId}/dns_records/${flags.id}`, 'PATCH', body);
    console.log(`${flags.id} (PATCH) : ${res.success}`);
    if (!res.success) fail(dump(res));
    console.log(`  ${res.result.type} ${res.result.name} -> ${res.result.content}`);
    return;
  }

  if (cmd === 'delete') {
    if (!flags.id) fail('delete 需要 --id');
    const res = await req(`/zones/${zoneId}/dns_records/${flags.id}`, 'DELETE');
    console.log(`${flags.id} (DELETE) : ${res.success}`);
    if (!res.success) fail(dump(res));
    return;
  }

  console.log('用法: node scripts/cf-dns.js <list|add|update|delete> [参数]');
  console.log('  list   [TYPE]');
  console.log('  add    --type TXT --name _dmarc --content "v=DMARC1; ..."');
  console.log('  update --id <recordId> --content "..."');
  console.log('  delete --id <recordId>');
  process.exit(1);
})();
