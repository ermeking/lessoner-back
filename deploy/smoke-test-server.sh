#!/bin/sh
# For CI: remote-deploy.sh on this very machine, with a stub instead of the site.
# Checks the installation, the limits behind another proxy and a second run.
# Usage: smoke-test-server.sh <image> <tag>
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
say() { echo "══ $*"; }
fail() { echo "FAILED: $*"; exit 1; }
finish() {
  code=$?
  cd /opt/lessoner 2> /dev/null && { [ $code -eq 0 ] || docker compose logs --tail 60; docker compose down -v; }
  exit $code
}
trap finish EXIT
sudo install -d -o "$(id -u)" /opt/lessoner
printf 'FROM traefik/whoami\nENV WHOAMI_PORT_NUMBER=3000\n' | docker build -q -t web-stub:latest -

deploy() {
  YES=1 SKIP_PULL=1 API_IMAGE=$1 API_TAG=$2 WEB_IMAGE=web-stub \
    CONTENT_DIR="$HERE/../test/fixtures/content" "$HERE/remote-deploy.sh" local lessoner.example.com
}
sql() { (cd /opt/lessoner && docker compose exec -T postgres psql -U edu -tAc "$1"); }

# GitHub's machine may have a listener of its own (127.0.0.2:443): only new ones count.
web_ports() { ss -ltn | awk '{print $4}' | grep -E ':(80|443)$' | sort; }
ports_before=$(web_ports || true)

say "first run"
deploy "$1" "$2"
[ "$(stat -c %a /opt/lessoner/.env)" = 600 ] || fail ".env is readable by others: $(stat -c %a /opt/lessoner/.env)"
[ "$(web_ports || true)" = "$ports_before" ] || fail "ports 80 and 443 must stay free"
ss -ltn | grep 8190 | grep -q '127.0.0.1:8190' || fail "the port is not local"

say "limits behind the proxy"
login() { # <address the proxy saw>, the first one is forged by the visitor
  curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:8190/api/v1/auth/login \
    -H 'Host: lessoner.example.com' -H 'Origin: https://lessoner.example.com' -H 'X-Forwarded-Proto: https' \
    -H "X-Forwarded-For: 198.51.100.$2, $1" -H 'Content-Type: application/json' \
    -d '{"email":"a@example.com","password":"wrong"}'
}
for i in $(seq 10); do c=$(login 203.0.113.7 "$i"); [ "$c" = 401 ] || fail "login $i: $c"; done
[ "$(login 203.0.113.7 11)" = 429 ] || fail "a forged address gets around the limit"
[ "$(login 203.0.113.8 1)" = 401 ] || fail "visitors share one limit"
curl -s -H 'X-Forwarded-Proto: https' http://127.0.0.1:8190/ | grep -q 'X-Forwarded-Proto: https' || fail "https is lost"

say "a letter"
curl -s -o /dev/null -w 'register: %{http_code}\n' -X POST http://127.0.0.1:8190/api/v1/auth/register \
  -H 'Origin: https://lessoner.example.com' -H 'X-Forwarded-For: 203.0.113.9' -H 'Content-Type: application/json' \
  -d '{"email":"new@example.com","password":"long-enough-1","name":"Test","locale":"ru"}'
for _ in $(seq 15); do curl -s http://127.0.0.1:8191/api/v1/messages | grep -q new@example.com && break; sleep 1; done
curl -s http://127.0.0.1:8191/api/v1/messages | grep -q new@example.com || fail "the letter did not reach Mailpit"

say "second run keeps the data"
before=$(cat /opt/lessoner/.env)
deploy "$1" "$2"
[ "$before" = "$(cat /opt/lessoner/.env)" ] || fail ".env was changed"
[ "$(sql "SELECT count(*) FROM \"User\" WHERE email = 'new@example.com'")" = 1 ] || fail "the data is lost"
(cd /opt/lessoner && ./backup.sh) || fail "backup"
say "the domain in the Caddy of the server"
sudo apt-get install -y -q caddy > /dev/null
connect() { sudo sh -s lessoner.localhost < "$HERE/connect-caddy.sh"; }
other() { curl -sk --resolve other.localhost:443:127.0.0.1 https://other.localhost/; }
# A file without braces belongs to one site: a second block breaks it, the script must step back.
printf 'other.localhost\nbind 127.0.0.1\nrespond "other site"\n' | sudo tee /etc/caddy/Caddyfile > /dev/null
sudo systemctl restart caddy; sleep 3
sudo cat /etc/caddy/Caddyfile > /tmp/caddyfile.old
connect && fail "a broken file must stop the script"
sudo cmp /etc/caddy/Caddyfile /tmp/caddyfile.old || fail "the old settings did not come back"
[ "$(other)" = "other site" ] || fail "the other site is down after the step back"
# An ordinary file.
printf '{\n\tdefault_bind 127.0.0.1\n}\nother.localhost {\n\trespond "other site"\n}\n' | sudo tee /etc/caddy/Caddyfile > /dev/null
sudo systemctl reload caddy; sleep 2
connect || fail "connect"
connect | grep -q 'already in the settings' || fail "the second run"
[ "$(other)" = "other site" ] || fail "the other site is down"
site() { curl -sk --resolve lessoner.localhost:443:127.0.0.1 "https://lessoner.localhost$1"; }
site /ru | grep -q 'X-Forwarded-Proto: https' || fail "https is lost on the way to the site"
site /ru | grep -q 'X-Forwarded-For: 127.0.0.1' || fail "the visitor's address is lost"

say "all good"
