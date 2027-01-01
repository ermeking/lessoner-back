#!/bin/sh
# For CI: starts the production stack on localhost with a stub instead of the site and walks through
# the README: health, limits, import, pictures, backup, restore. Usage: smoke-test.sh <image> <tag>
set -eu
SOURCE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d)
cp "$SOURCE"/docker-compose.prod.yml "$SOURCE"/Caddyfile "$SOURCE"/*.sh "$WORK"
cd "$WORK"
cat > .env <<ENV
DOMAIN=localhost
API_IMAGE=$1
API_TAG=$2
WEB_IMAGE=traefik/whoami
WEB_TAG=latest
POSTGRES_PASSWORD=$(openssl rand -hex 24)
SMTP_HOST=smtp.invalid
MAIL_FROM="Test <test@example.com>"
BACKUP_UPLOAD_CMD='cp "\$1" $WORK/uploaded.dump'
ENV
cat > docker-compose.override.yml <<YAML
services:
  web:
    environment: { WHOAMI_PORT_NUMBER: "3000" }
YAML
export COMPOSE_FILE=docker-compose.prod.yml:docker-compose.override.yml
finish() {
  code=$?
  [ $code -eq 0 ] || { docker compose logs --tail 60; ports; }
  docker compose down -v
  exit $code
}
trap finish EXIT
ports() { sudo ss -tulnp | grep -E ':(80|443) ' || echo "nobody listens on 80 and 443"; }
say() { echo "── $*"; }
fail() { echo "FAILED: $*"; exit 1; }
sql() { docker compose exec -T postgres psql -U edu -tAc "$1"; }
code() { curl -sk -o /dev/null -w '%{http_code}' "$@"; }
SITE=https://localhost

say "start"
# On GitHub's machines Docker sometimes finds port 443 taken with nobody listening on it: one more
# try, and if the port is really held, the list above the error names the holder.
docker compose up -d --wait --wait-timeout 180 || {
  ports
  sleep 15
  docker compose up -d --wait --wait-timeout 180
}
for _ in $(seq 30); do [ "$(code $SITE/api/v1/health)" = 200 ] && break; sleep 1; done
curl -sk $SITE/api/v1/health | grep -q '"db":"ok"' || fail "health"
curl -sk $SITE/ | grep -q 'X-Forwarded-Proto: https' || fail "the site is not behind the proxy"
[ "$(code $SITE/api/docs-json)" = 404 ] || fail "swagger is open"
[ "$(docker compose exec -T api id -un)" = node ] || fail "the API runs as root"

say "import"
docker compose run --rm -T -v "$SOURCE/../test/fixtures/content:/content:ro" api \
  node dist/src/cli/main.js /content --course example
[ "$(sql 'SELECT count(*) FROM "Lesson"')" = 2 ] || fail "import"
picture=$(sql "SELECT substring(body from '/media/[^)]+') FROM \"LessonTranslation\" WHERE body LIKE '%/media/%'")
curl -skD - -o /dev/null "$SITE$picture" | tee headers.txt
grep -qi '^HTTP.* 200' headers.txt || fail "picture"
grep -qi 'content-type: image/svg' headers.txt || fail "picture type"
grep -qi 'cache-control: .*immutable' headers.txt || fail "picture cache"

say "limits are counted by the visitor"
login() {
  code -X POST "$SITE/api/v1/auth/login" -H "Origin: $SITE" -H 'Content-Type: application/json' \
    -H "X-Forwarded-For: 10.9.8.$1" -d '{"email":"a@example.com","password":"wrong"}'
}
for i in $(seq 10); do [ "$(login "$i")" = 401 ] || fail "login $i"; done
[ "$(login 11)" = 429 ] || fail "a forged address gets around the limit"
# The site reads the API directly; 310 pages in a minute is more than one visitor may ask for.
docker compose exec -T api node -e '
  (async () => { for (let i = 0; i < 310; i++) {
    const r = await fetch("http://127.0.0.1:3000/api/v1/catalog/tracks?locale=ru");
    if (r.status !== 200) { console.log("status", r.status, "at", i); process.exit(1); } } })()' ||
  fail "the site runs into the limit of one visitor"

say "backup and restore"
./backup.sh
cmp backups/edu-*.dump uploaded.dump || fail "upload"
sql 'DELETE FROM "Course"' > /dev/null
[ "$(sql 'SELECT count(*) FROM "Lesson"')" = 0 ] || fail "the test did not delete"
./restore.sh backups/edu-*.dump && fail "restore without --yes"
./restore.sh backups/edu-*.dump --yes
[ "$(sql 'SELECT count(*) FROM "Lesson"')" = 2 ] || fail "restore"
[ "$(code $SITE/api/v1/health)" = 200 ] || fail "health after the restore"

say "all good"
