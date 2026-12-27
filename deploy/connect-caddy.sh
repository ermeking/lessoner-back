#!/bin/sh
# Runs on the server, as root: gives a domain to Lessoner in the Caddy that already serves other sites.
#
#   ssh root@server 'sh -s domain' < connect-caddy.sh
#
# Adds one block to the end of the Caddyfile and reloads Caddy without a stop. The old file is kept;
# it comes back by itself when the new one is wrong or when another site answers worse than before.
set -eu
DOMAIN=${1:?usage: connect-caddy.sh <domain>}
case $DOMAIN in *[!a-z0-9.-]* | "") echo "Bad domain: $DOMAIN"; exit 1 ;; esac
PORT=${PROXY_PORT:-8190}
stop() { echo "STOPPED: $*"; exit 1; }

[ "$(id -u)" = 0 ] || stop "root is needed"
curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/v1/health" || stop "Lessoner does not answer on 127.0.0.1:$PORT, install it first"

# The Caddy of the server itself: those in containers have another mount namespace.
PID=
for p in $(pgrep -x caddy); do
  [ "$(readlink "/proc/$p/ns/mnt")" = "$(readlink /proc/$$/ns/mnt)" ] && PID=$p
  grep -qE 'docker|containerd|kubepods' "/proc/$p/cgroup" || PID=$p
done
[ -n "$PID" ] || stop "Caddy is not running on the server itself"
CADDY=$(readlink "/proc/$PID/exe")
RUNS_AS=$(stat -c %U "/proc/$PID")
CONFIG=$(tr '\0' '\n' < "/proc/$PID/cmdline" | grep -A1 -xE -- '--config|-config' | tail -1)
[ -n "$CONFIG" ] || CONFIG=/etc/caddy/Caddyfile
echo "Caddy: $("$CADDY" version | cut -d' ' -f1), runs as $RUNS_AS, settings: $CONFIG"
[ -f "$CONFIG" ] || stop "there is no file $CONFIG"
case $CONFIG in *.json) stop "the settings are JSON, not a Caddyfile" ;; esac

# As the user of Caddy, not as root: a check also opens log files, and root would own them.
validate() { runuser -u "$RUNS_AS" -- "$CADDY" validate --adapter caddyfile --config "$1" > /tmp/lessoner-caddy.log 2>&1; }
reload() {
  if systemctl is-active -q caddy 2> /dev/null; then systemctl reload caddy; else
    "$CADDY" reload --adapter caddyfile --config "$CONFIG"
  fi
}
# "<status> <host>" for every site Caddy knows, asked on this server.
answers() {
  "$CADDY" adapt --adapter caddyfile --config "$CONFIG" 2> /dev/null |
    grep -o '"host":\[[^]]*\]' | grep -oE '"[a-z0-9.-]+\.[a-z0-9-]+"' | tr -d '"' | sort -u |
    grep -vxF "$DOMAIN" | while read -r host; do
      echo "$(curl -sk -o /dev/null -m 10 -w '%{http_code}' --resolve "$host:443:127.0.0.1" "https://$host/" || true) $host"
    done
}

validate "$CONFIG" || { tail -3 /tmp/lessoner-caddy.log; stop "the present settings do not pass a check outside of the service, nothing was changed"; }
if "$CADDY" adapt --adapter caddyfile --config "$CONFIG" 2> /dev/null | grep -qF "\"$DOMAIN\""; then
  echo "$DOMAIN is already in the settings, nothing to add."
else
  before=$(answers)
  echo "Sites before:"; echo "$before" | sed 's/^/  /'
  BACKUP="$CONFIG.before-lessoner-$(date +%Y%m%d-%H%M%S)"
  cp -p "$CONFIG" "$BACKUP"
  back() { cat "$BACKUP" > "$CONFIG"; }
  cat >> "$CONFIG" <<BLOCK

# Lessoner, /opt/lessoner
$DOMAIN {
	reverse_proxy 127.0.0.1:$PORT
}
BLOCK
  validate "$CONFIG" || { back; tail -3 /tmp/lessoner-caddy.log; stop "the new block does not fit the file, the old settings are back"; }
  reload || { back; reload || true; stop "Caddy did not take the new settings, the old ones are back"; }
  sleep 3
  after=$(answers)
  if [ "$before" != "$after" ]; then
    sleep 5; after=$(answers)
  fi
  if [ "$before" != "$after" ]; then
    back; reload
    echo "Sites after:"; echo "$after" | sed 's/^/  /'
    stop "other sites answer differently, the old settings are back"
  fi
  echo "Other sites answer as before. The old settings: $BACKUP"
fi

echo "Waiting for the certificate of $DOMAIN"
for _ in $(seq 30); do
  # -k only on localhost names: elsewhere the certificate must be real.
  case $DOMAIN in *.localhost) k=-k ;; *) k= ;; esac
  # shellcheck disable=SC2086
  code=$(curl -s $k -o /dev/null -m 10 -w '%{http_code}' --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/v1/health" || true)
  [ "$code" = 200 ] && { echo "DONE: https://$DOMAIN works"; exit 0; }
  sleep 3
done
echo "The certificate is not ready yet (answer: $code). The other sites are not affected. Last messages of Caddy:"
journalctl -u caddy -n 15 --no-pager 2> /dev/null | cut -c1-400 || true
exit 1
