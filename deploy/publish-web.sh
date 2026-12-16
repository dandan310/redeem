#!/usr/bin/env bash
# 发布静态页面：把商户端 / 运营后台的页面文件复制到 Nginx 的站点目录，并把 config.js 切到接口模式。
# 用法（在仓库根目录）：WEB_DIR=/srv/lsl/web ./deploy/publish-web.sh
#   站点挂在子路径（如 https://域名/redeem/）时加 API=/redeem/api，服务端 .env.server 同时设 BASE_PATH=/redeem
set -euo pipefail
cd "$(dirname "$0")/.."
WEB_DIR="${WEB_DIR:-/srv/lsl/web}"
API="${API:-/api}"
mkdir -p "$WEB_DIR"
cp index.html admin.html store.js api.js admin-api.js fx.js app.js admin.js styles.css themes.css "$WEB_DIR"/
rm -rf "$WEB_DIR/assets" && cp -r assets "$WEB_DIR/assets"
echo "window.LSL_CONFIG = { api: '$API' };" > "$WEB_DIR/config.js"
echo "页面已发布到 $WEB_DIR（接口 $API）"
