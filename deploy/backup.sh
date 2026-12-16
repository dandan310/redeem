#!/usr/bin/env bash
# 数据库逻辑备份（RDS 自带自动备份，这里是额外的每日逻辑备份，便于单表恢复与恢复演练）
# 用法：DATABASE_URL=postgresql://... BACKUP_DIR=/data/backup ./backup.sh
#   可选 OSS_BACKUP=oss://bucket/backup/ （需已安装并配置 ossutil）上传异地
#   crontab：30 3 * * * DATABASE_URL=... /srv/lsl/deploy/backup.sh >> /var/log/lsl-backup.log 2>&1
set -euo pipefail
: "${DATABASE_URL:?需要 DATABASE_URL}"
BACKUP_DIR="${BACKUP_DIR:-/data/backup}"
KEEP_DAYS="${KEEP_DAYS:-14}"
mkdir -p "$BACKUP_DIR"
file="$BACKUP_DIR/lsl-$(date +%Y%m%d-%H%M%S).dump"
pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$file"
pg_restore --list "$file" > /dev/null # 校验备份文件可读
echo "$(date '+%F %T') 备份完成 $file ($(du -h "$file" | cut -f1))"
if [ -n "${OSS_BACKUP:-}" ]; then ossutil cp "$file" "$OSS_BACKUP"; fi
find "$BACKUP_DIR" -name 'lsl-*.dump' -mtime +"$KEEP_DAYS" -delete
# 测试环境数据库在 Docker 里（docker-compose.db.yml）时，宿主机不用装 pg_dump，可以直接：
#   docker compose -f docker-compose.yml -f docker-compose.db.yml exec -T db pg_dump -U lsl --format=custom lsl > /data/backup/lsl-$(date +%Y%m%d).dump
