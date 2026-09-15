#!/usr/bin/env bash
# 为 lakbtc.com 配置 HTTPS 源站（配合 Cloudflare SSL 模式 = Full (strict)）
#
# 用法（在服务器上执行）：
#   sudo bash deploy-tls.sh <证书文件> <私钥文件>   # 推荐：Cloudflare Origin CA 证书
#   sudo bash deploy-tls.sh                         # 不带参数：生成自签证书（只能配 Full，不能 strict）
#
# 证书怎么来（Cloudflare 面板）：
#   SSL/TLS → 源服务器 → 创建证书 → 主机名选 lakbtc.com 与 *.lakbtc.com → 有效期 15 年
#   复制「源证书」存成 lakbtc-origin.crt、「私钥」存成 lakbtc-origin.key，上传到服务器 /tmp
#
# 前置条件：
#   - 云安全组 / 防火墙已放行 443（腾讯云：轻量应用服务器 → 防火墙，或 CVM → 安全组）
#   - 服务器 ufw 若启用，需 sudo ufw allow 443/tcp
set -e

CERT_SRC="$1"
KEY_SRC="$2"
CERT_DST=/etc/ssl/certs/lakbtc.com.crt
KEY_DST=/etc/ssl/private/lakbtc.com.key

if [ -n "$CERT_SRC" ] && [ -n "$KEY_SRC" ]; then
  echo "== 安装提供的证书"
  sudo install -m 644 "$CERT_SRC" "$CERT_DST"
  sudo install -m 600 "$KEY_SRC" "$KEY_DST"
else
  echo "== 未提供证书，生成自签（只适用 Cloudflare Full 模式，strict 会握手失败）"
  sudo openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
    -keyout "$KEY_DST" -out "$CERT_DST" \
    -subj "/CN=lakbtc.com" \
    -addext "subjectAltName=DNS:lakbtc.com,DNS:www.lakbtc.com" > /dev/null 2>&1
  sudo chmod 600 "$KEY_DST"
fi

echo "== 证书信息"
sudo openssl x509 -in "$CERT_DST" -noout -subject -issuer -dates

# 证书与私钥是否配对（ECDSA 证书无法用 modulus 比对，只提示）
MOD_CERT=$(sudo openssl x509 -noout -modulus -in "$CERT_DST" 2>/dev/null | openssl md5 || true)
MOD_KEY=$(sudo openssl rsa -noout -modulus -in "$KEY_DST" 2>/dev/null | openssl md5 || true)
if [ -n "$MOD_CERT" ] && [ "$MOD_CERT" = "$MOD_KEY" ]; then
  echo "  证书与私钥匹配 OK"
else
  echo "  !! 未能确认证书与私钥配对（可能是 ECDSA 证书），请自行核对"
fi

echo "== nginx vhost（80 + 443）"
sudo tee /etc/nginx/sites-available/lakbtc.com > /dev/null <<'NGINX'
server {
    listen 80;
    listen [::]:80;
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;

    server_name lakbtc.com www.lakbtc.com _;

    ssl_certificate     /etc/ssl/certs/lakbtc.com.crt;
    ssl_certificate_key /etc/ssl/private/lakbtc.com.key;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_ciphers         ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-CHACHA20-POLY1305:ECDHE-RSA-CHACHA20-POLY1305;
    ssl_prefer_server_ciphers off;
    ssl_session_cache   shared:SSL:10m;
    ssl_session_timeout 1d;
    ssl_session_tickets off;

    # 故意不做 80 -> 443 强跳转：Cloudflare 模式切换期间保留 80 可用，避免重定向循环。
    # 确认 Full (strict) 稳定运行后，可把下面两行取消注释再加跳转。
    # if ($http_x_forwarded_proto = "http") { return 301 https://$host$request_uri; }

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

echo "== 本机验证"
curl -s -o /dev/null -w "http :%{http_code}\n" -H "Host: lakbtc.com" http://127.0.0.1/
curl -sk -o /dev/null -w "https:%{http_code}\n" -H "Host: lakbtc.com" https://127.0.0.1/
sudo systemctl is-active nginx

echo
echo "== 下一步"
echo "1) 确认 443 已监听：sudo ss -lntp | grep ':443'"
echo "2) 云安全组放行 443，然后从外部测试：curl -sSI https://lakbtc.com --resolve lakbtc.com:443:<源站IP>"
echo "3) 回 Cloudflare：SSL/TLS -> 概览 -> 加密模式改为 Full (strict)"
