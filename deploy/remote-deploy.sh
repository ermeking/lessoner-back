#!/bin/sh
# Installs or updates Lessoner on a server that already serves other sites.
#
#   ./remote-deploy.sh root@server domain        from your own computer, over your SSH
#   ./remote-deploy.sh local domain              on the server itself
#
# Looks first and asks before it changes anything. Writes only to /opt/lessoner and to its own
# containers; other containers and the settings of the proxy are not touched.
# Options in the environment: YES=1 (do not ask), CONTENT_DIR (folder with the lessons).
set -eu

TARGET=${1:?usage: remote-deploy.sh <user@server|local> <domain>}
DOMAIN=${2:?usage: remote-deploy.sh <user@server|local> <domain>}
case $DOMAIN in *[!a-z0-9.-]* | "") echo "Bad domain: $DOMAIN"; exit 1 ;; esac
APP_DIR=/opt/lessoner
HERE=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
# macOS: no ._ files in the archives.
export COPYFILE_DISABLE=1

# One connection for all the steps: a password or a passphrase is asked once.
on_server() {
  if [ "$TARGET" = local ]; then sh -c "$1"; else
    ssh -n -o ControlMaster=auto -o ControlPath="$TMP/ssh" -o ControlPersist=60 "$TARGET" "$1"
  fi
}
finish() {
  [ "$TARGET" = local ] || ssh -o ControlPath="$TMP/ssh" -O exit "$TARGET" 2> /dev/null || true
  rm -rf "$TMP"
}
trap finish EXIT
say() { printf '\n── %s\n' "$*"; }

say "1. Looking at the server (nothing is changed)"
cat > "$TMP/look.sh" <<'LOOK'
problem=0
bad() { echo "PROBLEM: $*"; problem=1; }
. /etc/os-release && echo "System: $PRETTY_NAME, $(uname -m)"
[ "$(uname -m)" = x86_64 ] || bad "the images are built for x86_64 only"
mem=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
disk=$(df -Pm /opt | awk 'NR==2 {print $4}')
echo "Free memory: $mem MB, free disk: $disk MB"
installed=no; [ -f /opt/lessoner/docker-compose.prod.yml ] && installed=yes
echo "Lessoner is installed: $installed"
if [ "$installed" = no ]; then
  [ "$mem" -ge 1200 ] || bad "at least 1200 MB of free memory is needed"
  [ "$disk" -ge 5000 ] || bad "at least 5000 MB of free disk is needed"
fi
if docker compose version > /dev/null 2>&1; then
  v=$(docker compose version --short | sed 's/^v//'); echo "Docker Compose: $v"
  major=${v%%.*}; rest=${v#*.}; minor=${rest%%.*}
  [ "$major" -gt 2 ] || { [ "$major" -eq 2 ] && [ "$minor" -ge 24 ]; } || bad "Docker Compose 2.24 or newer is needed"
  echo "Containers:"; docker ps --format '  {{.Names}}  {{.Image}}  {{.Ports}}'
else
  bad "Docker with the compose plugin is not available"
fi
echo "Who listens on ports 80 and 443:"
ss -ltnp 2> /dev/null | awk '$4 ~ /:(80|443)$/ {print "  " $4 "  " $6}' | sort -u
if [ "$installed" = no ]; then
  for port in 8190 8191; do
    if ss -ltn | awk '{print $4}' | grep -q ":$port\$"; then bad "port $port is taken"; fi
  done
fi
if command -v nginx > /dev/null; then
  echo "nginx on the server itself, sites:"; ls /etc/nginx/sites-enabled /etc/nginx/conf.d 2> /dev/null | sed 's/^/  /'
fi
command -v certbot > /dev/null && echo "certbot: installed"
exit $problem
LOOK
on_server "$(cat "$TMP/look.sh")" || { echo; echo "Stopped, nothing was changed. Send the text above to Claude."; exit 1; }

say "2. Domain $DOMAIN, folder $APP_DIR"
if [ "${YES:-}" != 1 ]; then
  printf 'Install Lessoner next to the running sites? [y/N] '
  read -r answer
  case $answer in y | Y | yes | д | Д | да) ;; *) echo "Nothing was changed."; exit 0 ;; esac
fi

say "3. Lessons"
if [ -z "${CONTENT_DIR:-}" ]; then
  CONTENT_DIR=$TMP/content
  git clone -q --depth 1 git@github.com:ermeking/lessoner-content.git "$CONTENT_DIR" 2> /dev/null ||
    git clone -q --depth 1 https://github.com/ermeking/lessoner-content.git "$CONTENT_DIR" ||
    { echo "The lessons could not be downloaded, they can be imported later."; CONTENT_DIR=; }
fi

say "4. Files"
tar -C "$HERE" -cf "$TMP/deploy.tar" docker-compose.prod.yml docker-compose.behind-proxy.yml \
  docker-compose.test-mail.yml Caddyfile backup.sh restore.sh
copy() { # <tar file> <folder on the server>
  if [ "$TARGET" = local ]; then mkdir -p "$2" && tar -C "$2" -xf "$1"; else
    ssh -o ControlPath="$TMP/ssh" "$TARGET" "mkdir -p '$2' && tar -C '$2' --no-same-owner -xf -" < "$1"
  fi
}
copy "$TMP/deploy.tar" "$APP_DIR"
if [ -n "$CONTENT_DIR" ]; then
  # Only the files of the lessons, without the history of the repository.
  tar -C "$CONTENT_DIR" -cf "$TMP/content.tar" courses tracks glossary.yaml
  on_server "rm -rf $APP_DIR/content"
  copy "$TMP/content.tar" "$APP_DIR/content"
  on_server "chmod -R a+rX $APP_DIR/content"
fi
# Written once: the password of the database must stay the same between updates.
on_server "cd $APP_DIR && [ -f .env ] || (umask 077; : > .env; chmod 600 .env; cat > .env <<ENV
COMPOSE_FILE=docker-compose.prod.yml:docker-compose.behind-proxy.yml:docker-compose.test-mail.yml
DOMAIN=$DOMAIN
API_IMAGE=${API_IMAGE:-ghcr.io/ermeking/lessoner-back}
API_TAG=${API_TAG:-latest}
WEB_IMAGE=${WEB_IMAGE:-ghcr.io/ermeking/lessoner-front}
WEB_TAG=${WEB_TAG:-latest}
POSTGRES_PASSWORD=\$(openssl rand -hex 24)
SMTP_HOST=mailpit
SMTP_PORT=1025
MAIL_FROM=\"Lessoner <no-reply@$DOMAIN>\"
BACKUP_UPLOAD_CMD=
ENV
)"

say "5. Images"
[ "${SKIP_PULL:-}" = 1 ] || on_server "cd $APP_DIR && docker compose pull -q" || {
  echo "The images could not be downloaded. Most likely the packages on GitHub are still private:"
  echo "  https://github.com/ermeking?tab=packages → package → Package settings → Change visibility → Public"
  echo "Then run this command again. Nothing has been started yet."
  exit 1
}

say "6. Start"
on_server "cd $APP_DIR && docker compose up -d --wait --wait-timeout 180" || {
  on_server "cd $APP_DIR && docker compose ps -a; docker compose logs --tail 40 api web caddy"
  echo "It did not start. Send the text above to Claude. The other sites are not affected."
  exit 1
}

if [ -n "$CONTENT_DIR" ]; then
  say "7. Import of the lessons"
  on_server "cd $APP_DIR && docker compose run --rm -T -v $APP_DIR/content:/content:ro api node dist/src/cli/main.js /content" |
    grep -E '^(Created|Updated|Unchanged|Skipped|Error)' || echo "The import reported a problem, the site works without it."
fi

say "Check"
on_server "curl -s http://127.0.0.1:8190/api/v1/health; echo; curl -s -o /dev/null -w 'site: %{http_code}\n' http://127.0.0.1:8190/ru; cd $APP_DIR && docker compose ps --format 'table {{.Service}}\t{{.Status}}'"
echo
echo "Lessoner runs on the server, on 127.0.0.1:8190. It is not on the internet yet:"
echo "  1. DNS: record A, $DOMAIN → the address of the server."
echo "  2. The proxy of the server must send $DOMAIN to 127.0.0.1:8190."
echo "Send this whole text to Claude, it will prepare step 2 for the proxy found above."
