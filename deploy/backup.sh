#!/bin/sh
# Backup of the database: a dump, rotation in 14 days, a copy outside of the server.
# Cron: 0 21 * * * /opt/edu/backup.sh >> /opt/edu/backups/backup.log 2>&1
set -eu
cd "$(dirname "$0")"
# shellcheck disable=SC1091
. ./.env

KEEP_DAYS=14
DIR=${BACKUP_DIR:-./backups}
FILE="$DIR/edu-$(date -u +%Y%m%d-%H%M%S).dump"

umask 077
mkdir -p "$DIR"
# Under a temporary name first: an interrupted dump must not look like a backup.
trap 'rm -f "$FILE.tmp"' EXIT
docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -U edu -Fc edu > "$FILE.tmp"
docker compose -f docker-compose.prod.yml exec -T postgres pg_restore --list < "$FILE.tmp" > /dev/null
mv "$FILE.tmp" "$FILE"
echo "$(date -u +%FT%TZ) saved $FILE ($(wc -c < "$FILE") bytes)"

if [ -n "${BACKUP_UPLOAD_CMD:-}" ]; then
  sh -c "$BACKUP_UPLOAD_CMD" upload "$FILE"
  echo "$(date -u +%FT%TZ) uploaded"
else
  echo "WARNING: BACKUP_UPLOAD_CMD is empty, the backup is only on this server"
fi

# Old files go last: when a new backup fails, the old ones stay.
find "$DIR" -name 'edu-*.dump' -mtime +$((KEEP_DAYS - 1)) -delete
