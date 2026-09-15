#!/usr/bin/env bash
# 为新站点补齐 HTTPS（自签证书）：同时监听 80/443，兼容 Cloudflare 灵活/完整模式，不做强制跳转避免重定向循环
set -e

if ! command -v openssl > /dev/null 2>&1; then
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssl
fi

sudo openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
  -keyout /etc/ssl/private/lakbtc-selfsigned.key \
  -out /etc/ssl/certs/lakbtc-selfsigned.crt \
  -subj "/CN=lakbtc.com" \
  -addext "subjectAltName=DNS:lakbtc.com,DNS:www.lakbtc.com" > /dev/null 2>&1
sudo chmod 600 /etc/ssl/private/lakbtc-selfsigned.key

sudo tee /etc/nginx/sites-available/lakbtc.com > /dev/null <<'NGINX'
server {
    listen 80;
    listen [::]:80;
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;

    server_name lakbtc.com www.lakbtc.com _;

    ssl_certificate     /etc/ssl/certs/lakbtc-selfsigned.crt;
    ssl_certificate_key /etc/ssl/private/lakbtc-selfsigned.key;
    ssl_protocols       TLSv1.2 TLSv1.3;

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

sudo nginx -t
sudo systemctl restart nginx

echo "== verify"
curl -s -o /dev/null -w "http:%{http_code}\n" -H "Host: lakbtc.com" http://127.0.0.1/
curl -sk -o /dev/null -w "https:%{http_code}\n" -H "Host: lakbtc.com" https://127.0.0.1/
curl -s -o /dev/null -w "board:%{http_code}\n" http://127.0.0.1/board.html
curl -s -o /dev/null -w "404page:%{http_code}\n" http://127.0.0.1/__probe-lak.txt
sudo systemctl is-active nginx
