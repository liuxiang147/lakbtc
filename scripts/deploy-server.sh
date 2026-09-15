#!/usr/bin/env bash
# LAK 站点部署到本机 nginx：清空旧内容 -> 解压 dist -> 配置 lakbtc.com -> 重启
set -e

ZIP=/tmp/lakbtc-site.zip
ROOT=/var/www/lakbtc.com

echo "== prepare"
if ! command -v unzip > /dev/null 2>&1; then
  sudo apt-get update -qq
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq unzip
fi

echo "== clean old site"
sudo rm -rf "$ROOT"
sudo mkdir -p "$ROOT"
sudo unzip -q -o "$ZIP" -d "$ROOT"
sudo chown -R www-data:www-data "$ROOT"
sudo find "$ROOT" -type d -exec chmod 755 {} \;
sudo find "$ROOT" -type f -exec chmod 644 {} \;

echo "== nginx vhost"
sudo tee /etc/nginx/sites-available/lakbtc.com > /dev/null <<'NGINX'
server {
    listen 80;
    listen [::]:80;
    server_name lakbtc.com www.lakbtc.com _;

    root /var/www/lakbtc.com;
    index index.html;
    charset utf-8;

    gzip on;
    gzip_min_length 256;
    gzip_types text/plain text/css application/javascript application/json image/svg+xml;

    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;

    location / {
        try_files $uri $uri.html $uri/ =404;
    }

    location ~* \.(css|js|json|csv|svg|jpg|jpeg|png|gif|ico|woff2?)$ {
        expires 7d;
        add_header Cache-Control "public" always;
        try_files $uri =404;
    }

    access_log /var/log/nginx/lakbtc.access.log;
    error_log  /var/log/nginx/lakbtc.error.log;
}
NGINX

sudo rm -f /etc/nginx/sites-enabled/default
sudo ln -sf /etc/nginx/sites-available/lakbtc.com /etc/nginx/sites-enabled/lakbtc.com
sudo nginx -t
sudo systemctl enable nginx > /dev/null 2>&1
sudo systemctl restart nginx

echo "== result"
ls "$ROOT"
curl -s -o /dev/null -w "local-http:%{http_code}\n" -H "Host: lakbtc.com" http://127.0.0.1/
curl -s -o /dev/null -w "asset-http:%{http_code}\n" http://127.0.0.1/assets/img/lak-logo.svg
sudo systemctl is-active nginx
