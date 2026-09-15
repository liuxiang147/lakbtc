#!/usr/bin/env node
// 用法：$env:CF_API_TOKEN = "xxx"; node scripts/cf-dns-update.js
// 需要的 Token 权限：Zone - DNS - Edit（Zone Resources 选 lakbtc.com）
// 逻辑：同名已有 A → PATCH；同名是 CNAME Pages → 先删 CNAME 再建 A；否则直接 POST A
const ip = process.env.ORIGIN_IP || '43.160.222.208';
const proxied = (process.env.PROXIED || 'true') === 'true';
const token = process.env.CF_API_TOKEN;
if (!token) throw new Error('缺少 CF_API_TOKEN');

const api = 'https://api.cloudflare.com/client/v4';
const req = (path, method, body) =>
  fetch(api + path, {
    method: method || 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }).then((r) => r.json());

const dump = (res) => JSON.stringify(res.errors || res.result);

(async () => {
  const zone = await req('/zones?name=lakbtc.com');
  if (!zone.success || !zone.result.length) throw new Error('取不到 zone: ' + dump(zone));
  const zoneId = zone.result[0].id;
  console.log('zone: ' + zone.result[0].name + ' -> ' + zoneId);

  for (const name of ['lakbtc.com', 'www.lakbtc.com']) {
    const list = await req(`/zones/${zoneId}/dns_records?per_page=200`);
    const mine = (list.result || []).filter((r) => r.name === name);
    const existingA = mine.find((r) => r.type === 'A');
    const cnames = mine.filter((r) => r.type === 'CNAME');

    for (const c of cnames) {
      const del = await req(`/zones/${zoneId}/dns_records/${c.id}`, 'DELETE');
      console.log(`  删除 CNAME ${name} -> ${c.content} : ${del.success}`);
      if (!del.success) console.log('   ' + dump(del));
    }

    if (existingA) {
      const patch = await req(`/zones/${zoneId}/dns_records/${existingA.id}`, 'PATCH', {
        type: 'A', name, content: ip, ttl: 1, proxied,
      });
      console.log(`${name} -> ${ip} (PATCH) : ${patch.success}`);
      if (!patch.success) console.log('   ' + dump(patch));
      continue;
    }

    const post = await req(`/zones/${zoneId}/dns_records`, 'POST', {
      type: 'A', name, content: ip, ttl: 1, proxied,
    });
    console.log(`${name} -> ${ip} (CREATE) : ${post.success}`);
    if (!post.success) console.log('   ' + dump(post));
  }
})();
