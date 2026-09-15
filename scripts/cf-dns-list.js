#!/usr/bin/env node
// 列出 lakbtc.com zone 下全部 DNS 记录
const token = process.env.CF_API_TOKEN;
if (!token) throw new Error('缺少 CF_API_TOKEN');
const api = 'https://api.cloudflare.com/client/v4';
const req = (path, method, body) =>
  fetch(api + path, {
    method: method || 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }).then((r) => r.json());

(async () => {
  const zone = await req('/zones?name=lakbtc.com');
  const zoneId = zone.result[0].id;
  const list = await req(`/zones/${zoneId}/dns_records?per_page=200`);
  if (!list.success) { console.log(JSON.stringify(list.errors, null, 2)); return; }
  console.log('zoneId: ' + zoneId);
  list.result
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach((r) => {
      console.log([r.type.padEnd(6), r.name.padEnd(22), String(r.content).padEnd(48), 'ttl=' + r.ttl, 'proxy=' + r.proxied, 'id=' + r.id].join(' '));
    });
  console.log('total: ' + list.result.length);
})();
