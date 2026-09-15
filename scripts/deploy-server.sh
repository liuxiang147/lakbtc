#!/usr/bin/env bash
# LAK 站点部署：清空旧内容 -> 解压 dist -> 重载 nginx
#
# ⚠️ 本脚本**不再改写 nginx vhost**。
# vhost（80/443 监听、TLS 证书路径）由 scripts/deploy-tls.sh 统一管理；
# 若在这里再覆盖一份「只有 80 端口」的配置，会把 HTTPS 打回原形，
# 导致 Cloudflare Full (strict) 回源失败、全站 502。
#
# 首次部署顺序：先跑 deploy-tls.sh 生成 vhost，再跑本脚本上传站点文件。
set -e

ZIP=/tmp/lakbtc-site.zip
ROOT=/var/www/lakbtc.com

echo "== prepare"
if ! command -v unzip > /dev/null 2>&1; then
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq unzip
fi

if [ ! -e /etc/nginx/sites-enabled/lakbtc.com ]; then
  echo "!! 未发现已启用的 vhost，请先执行 scripts/deploy-tls.sh 生成 nginx 配置"
fi

echo "== clean old site"
sudo rm -rf "$ROOT"
sudo mkdir -p "$ROOT"
sudo unzip -q -o "$ZIP" -d "$ROOT"
sudo chown -R www-data:www-data "$ROOT"
sudo find "$ROOT" -type d -exec chmod 755 {} \;
sudo find "$ROOT" -type f -exec chmod 644 {} \;

echo "== 重载 nginx（不动 vhost）"
sudo nginx -t
sudo systemctl reload nginx

echo "== result"
ls "$ROOT"
curl -s  -o /dev/null -w "local-http    :%{http_code}\n" -H "Host: lakbtc.com" http://127.0.0.1/
curl -sk -o /dev/null -w "local-https   :%{http_code}\n" -H "Host: lakbtc.com" https://127.0.0.1/
curl -s  -o /dev/null -w "asset        :%{http_code}\n" http://127.0.0.1/assets/img/lak-logo.svg
curl -s  -o /dev/null -w "board        :%{http_code}\n" -H "Host: lakbtc.com" http://127.0.0.1/board.html
sudo systemctl is-active nginx
