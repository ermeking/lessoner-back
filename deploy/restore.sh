#!/bin/sh
# Replaces the database with a backup: ./restore.sh backups/edu-….dump --yes
set -eu
FILE=${1:?usage: ./restore.sh <file.dump> --yes}
[ "${2:-}" = "--yes" ] || {
  echo "The current database will be replaced with $FILE. Run again with --yes."
  exit 1
}
FILE=$(realpath "$FILE")
cd "$(dirname "$0")"
compose() { docker compose -f docker-compose.prod.yml "$@"; }

# The file is checked before anything is deleted.
compose exec -T postgres pg_restore --list < "$FILE" > /dev/null
compose stop api
compose exec -T postgres dropdb -U edu --force edu
compose exec -T postgres createdb -U edu edu
compose exec -T postgres pg_restore -U edu -d edu --no-owner --exit-on-error < "$FILE"
# A backup of an older version gets the missing migrations at the start.
compose up -d --wait api
echo "Restored from $FILE"
