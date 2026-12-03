#!/usr/bin/env bash
# Installs or updates Sleutel on the VPS:
#   sleutel_api      chats, settings and projects per Cloudflare Access e-mail (volume sleutel_data)
#   sleutel_runner   runs the model's commands in sandbox containers; the only one with the Docker socket
#   sleutel_egress   the way out for sandboxes with a limited network: only the hosts on their list
#   sandbox images   sleutel-sandbox ("base") and sleutel-sandbox-dev ("dev": Go, Node.js 22, PostgreSQL 16)
#   the page, and the nginx vhost when there is none yet, in the nginx_schreiffaut_webserver container
#
# Usage:  bash install.sh [AUD] [--nginx] [--no-dev]
#   AUD       Application Audience (AUD) tag of the "sleutel" Access app. Only needed the first time: after that
#             it is taken from the running sleutel_api, like everything else that container was given by hand
#             (SITE_ANTHROPIC_KEY, ALLOWED_EMAILS, ...).
#   --nginx   write the nginx vhost again. Without it an existing vhost is left alone, so what was added to it
#             by hand stays. (The old one is backed up either way.)
#   --no-dev  do not build the Development sandbox image (about 1 GB). Environments that pick it then say so.
#
# Optional settings, one NAME=value per line, read when the file exists:
#   /etc/sleutel/api.env      for sleutel_api
#   /etc/sleutel/runner.env   for sleutel_runner: the limits of the sandboxes (made on the first run)
set -euo pipefail

AUD=""; WRITE_VHOST=0; DEV=1
for a in "$@"; do
  case "$a" in
    --nginx) WRITE_VHOST=1 ;;
    --no-dev) DEV=0 ;;
    -h|--help) sed -n '2,/^set -euo/{/^set -euo/d;s/^# \{0,1\}//;p}' "$0"; exit 0 ;;
    -*) echo "Unknown option $a. See: bash install.sh --help"; exit 1 ;;
    *) AUD="$a" ;;
  esac
done
[ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }

TEAM="https://dailysurvival.cloudflareaccess.com"
NGINX=nginx_schreiffaut_webserver
HERE="$(cd "$(dirname "$0")" && pwd)"
ETC=/etc/sleutel
EGRESS=/var/lib/sleutel/egress            # shared by the runner, the egress proxy and the sandboxes with a limited network
SBXNET=sleutel_sandbox; SBXSUB=172.31.250.0/24

# What the running sleutel_api was started with, without what its image sets and what this script sets itself.
KEPT=$(mktemp); chmod 600 "$KEPT"; trap 'rm -f "$KEPT"' EXIT
if docker inspect sleutel_api >/dev/null 2>&1; then
  envs() { docker inspect "$1" --format '{{range .Config.Env}}{{println .}}{{end}}' 2>/dev/null | grep -E '^[A-Za-z_][A-Za-z0-9_]*=' || true; }
  # A name that was given twice has its last value, and one that was made empty (NAME= in api.env) is not kept.
  last() { awk -F= '{ if (!($1 in v)) order[++n] = $1; v[$1] = $0 } END { for (i = 1; i <= n; i++) if (v[order[i]] != order[i] "=") print v[order[i]] }'; }
  envs sleutel_api | last | grep -vxF -f <(envs "$(docker inspect sleutel_api --format '{{.Image}}')"; echo 'PATH=') \
    | grep -vE '^(PATH|HOSTNAME|HOME|NODE_VERSION|YARN_VERSION|RUNNER_URL|RUNNER_TOKEN)=' > "$KEPT" || true
fi
kept() { sed -n "s/^$1=//p" "$KEPT" | head -n 1; }
[ -n "$AUD" ] || AUD=$(kept CF_ACCESS_AUD)
if [ -z "$AUD" ]; then
  echo "Give the AUD tag: Zero Trust > Access > Applications > sleutel > Configure > Overview > Application Audience (AUD) Tag"
  echo "Usage: bash install.sh <AUD> [--nginx] [--no-dev]"; exit 1
fi
sed -i '/^CF_ACCESS_AUD=/d' "$KEPT"; echo "CF_ACCESS_AUD=$AUD" >> "$KEPT"
[ -n "$(kept CF_TEAM_DOMAIN)" ] || echo "CF_TEAM_DOMAIN=$TEAM" >> "$KEPT"
[ -n "$(kept TZ)" ] || echo "TZ=Europe/Brussels" >> "$KEPT"
KEEPS=$(sed 's/=.*//' "$KEPT" | grep -vE '^(CF_ACCESS_AUD|CF_TEAM_DOMAIN|TZ)$' | tr '\n' ' ' || true)

HTML=$(docker inspect "$NGINX" --format '{{range .Mounts}}{{if eq .Destination "/usr/share/nginx/html"}}{{.Source}}{{end}}{{end}}')
CONF=$(docker inspect "$NGINX" --format '{{range .Mounts}}{{if eq .Destination "/etc/nginx"}}{{.Source}}{{end}}{{end}}')/conf.d
NET=$(docker inspect "$NGINX" --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' | awk '{print $1}')
[ -d "$HTML" ] && [ -d "$CONF" ] && [ -n "$NET" ] || { echo "Could not find the volumes/network of $NGINX"; exit 1; }
echo "nginx html: $HTML"; echo "nginx conf: $CONF"; echo "network:    $NET"
[ -z "$KEEPS" ] || echo "kept from the running sleutel_api: $KEEPS"

STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP=/root/plugin-updates/sleutel-$STAMP
mkdir -p "$BACKUP"
cp -a "$HTML/sleutel/index.html" "$BACKUP/index.html" 2>/dev/null || true
cp -a "$CONF/sleutel.conf" "$BACKUP/sleutel.conf" 2>/dev/null || true
docker run --rm -v sleutel_data:/data -v "$BACKUP":/b alpine tar czf /b/sleutel_data.tgz -C /data . 2>/dev/null || true
echo "backup:     $BACKUP"

# Everything is built before a running container is touched: a build that fails leaves the old version running.
echo "== building the images (the sandbox images take several minutes the first time)"
# No build attestations: with them, Docker's containerd image store gives an image that is built again without a
# change a new ID every time, and stores the layers of the image that is built on top of it again.
export BUILDX_NO_DEFAULT_ATTESTATIONS=1
docker build -q -t sleutel-api "$HERE/api" >/dev/null
docker build -q -t sleutel-runner "$HERE/runner" >/dev/null
docker build -q -t sleutel-sandbox "$HERE/sandbox" >/dev/null
if [ $DEV = 1 ]; then
  docker build -q -t sleutel-sandbox-dev "$HERE/sandbox/dev" >/dev/null \
    || echo "!! The Development image could not be built. The rest goes on; an environment that uses it will say that it is missing."
fi
# The runner works as an ordinary user that is in the group of the Docker socket. Check that before the old one goes.
DGID=$(stat -c %g /var/run/docker.sock)
docker run --rm --user 1000:1000 --group-add "$DGID" --cap-drop ALL -v /var/run/docker.sock:/var/run/docker.sock sleutel-runner \
  node -e 'require("http").get({ socketPath: "/var/run/docker.sock", path: "/_ping" }, r => process.exit(r.statusCode === 200 ? 0 : 1)).on("error", () => process.exit(1))' \
  || { echo "The runner (user 1000, group $DGID) cannot use /var/run/docker.sock: the socket must be writable for its group. Nothing was changed."; exit 1; }

echo "== sandbox network and firewall"
docker network inspect $SBXNET >/dev/null 2>&1 || docker network create --driver bridge --subnet $SBXSUB \
  -o com.docker.network.bridge.enable_icc=false -o com.docker.network.bridge.name=br-sleutelsbx $SBXNET >/dev/null
SBXSUB=$(docker network inspect $SBXNET --format '{{(index .IPAM.Config 0).Subnet}}')
docker network inspect sleutel_internal >/dev/null 2>&1 || docker network create --internal sleutel_internal >/dev/null
# Firewall: what is on the sandbox network (sandboxes with open internet, and the egress proxy) may reach the
# public internet, but not this VPS, other containers or private networks.
cat > /usr/local/sbin/sleutel-sandbox-fw.sh <<FW
#!/bin/sh
set -e
S=$SBXSUB
for d in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16; do
  iptables -C DOCKER-USER -s \$S -d \$d -j DROP 2>/dev/null || iptables -I DOCKER-USER -s \$S -d \$d -j DROP
done
iptables -C INPUT -s \$S -j DROP 2>/dev/null || iptables -I INPUT -s \$S -j DROP
FW
chmod 755 /usr/local/sbin/sleutel-sandbox-fw.sh
cat > /etc/systemd/system/sleutel-sandbox-fw.service <<UNIT
[Unit]
Description=Firewall rules for the Sleutel sandbox network
After=docker.service
Requires=docker.service
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/sleutel-sandbox-fw.sh
RemainAfterExit=yes
[Install]
WantedBy=multi-user.target
UNIT
{ systemctl daemon-reload && systemctl enable sleutel-sandbox-fw.service; } >/dev/null 2>&1 \
  || echo "!! Could not enable sleutel-sandbox-fw.service: after a reboot the firewall rules must be put back by hand (/usr/local/sbin/sleutel-sandbox-fw.sh)."
/usr/local/sbin/sleutel-sandbox-fw.sh \
  || { echo "The firewall rules for the sandbox network could not be set (is iptables there?). The running containers were not touched."; exit 1; }

echo "== egress proxy and runner"
install -d -m 755 /var/lib/sleutel "$ETC"
install -d -m 755 -o 1000 -g 1000 "$EGRESS"
chown -R 1000:1000 "$EGRESS"
docker volume create sleutel_probe >/dev/null      # lets the runner see how full the disk with Docker's volumes is
if [ ! -f "$ETC/runner.env" ]; then
  cat > "$ETC/runner.env" <<'ENV'
# Settings of the Sleutel sandbox runner. Change them here, then run install.sh again.
SANDBOX_MEM_MB=768
MAX_PER_USER=3
IDLE_MIN=60
# More settings, with what they are when left out (see the README):
# MAX_MEM_MB=4096        the most memory one sandbox may get (half of the server's memory, at most 4096)
# TOTAL_MEM_MB=          all running sandboxes together (60% of the server's memory)
# SANDBOX_CPUS=1
# MAX_CPUS=2
# MAX_PIDS=1024
# MAX_DISK_MB=10240      the largest workspace on disk; 0 turns workspaces on disk off
# MAX_USER_DISK_MB=      all workspaces of one user together (three times MAX_DISK_MB)
# MAX_WORKSPACES=8       workspaces on disk per user
# MIN_FREE_MB=5120       this much of the server's disk stays free
# MAX_IDLE_MIN=720       the longest an environment may keep an unused sandbox
# SETUP_MAX_MIN=30       how long a setup script may run
# JOB_MAX_MIN=120        how long a background job may run
# MAX_BUILT_IMAGES=12    images with extra packages of environments that are kept; 0 turns extra packages off
# BUILD_MAX_MIN=20       how long installing the extra packages of an environment may take
# BUILT_KEEP_DAYS=30     an image with extra packages that nobody used this long is removed
# ALLOW_OPEN_NET=0       no open internet for sandboxes: only "no network" and "limited"
ENV
fi
TOKFILE=/root/.sleutel-runner-token
[ -s $TOKFILE ] || (umask 077; head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' > $TOKFILE)
RUNNER_TOKEN=$(cat $TOKFILE); export RUNNER_TOKEN
# Sandboxes of a runner from before the environments: the new one would not find them again.
for c in $(docker ps -aq --filter label=sleutel.sandbox=1); do
  [ -n "$(docker inspect "$c" --format '{{index .Config.Labels "sleutel.spec"}}' 2>/dev/null)" ] || docker rm -f "$c" >/dev/null 2>&1 || true
done
docker rm -f sleutel_runner sleutel_egress >/dev/null 2>&1 || true
# The proxy has no Docker socket and no way to the runner or the API: only its folder and the internet.
docker run -d --name sleutel_egress --restart unless-stopped --network $SBXNET \
  --user 1000:1000 --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 192m \
  -v "$EGRESS":/egress \
  --health-cmd 'test $(( $(date +%s) - $(stat -c %Y /egress/.alive) )) -lt 20' --health-interval 30s --health-timeout 3s \
  sleutel-runner node egress.js >/dev/null
docker run -d --name sleutel_runner --restart unless-stopped --network sleutel_internal \
  --user 1000:1000 --group-add "$DGID" --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 256m \
  -v /var/run/docker.sock:/var/run/docker.sock -v "$EGRESS":/egress -v sleutel_probe:/probe:ro \
  --env-file "$ETC/runner.env" \
  -e RUNNER_TOKEN -e SANDBOX_IMAGE=sleutel-sandbox -e SANDBOX_NETWORK=$SBXNET -e EGRESS_HOST_DIR="$EGRESS" \
  sleutel-runner >/dev/null

echo "== (re)starting container sleutel_api"
docker volume create sleutel_data >/dev/null
docker rm -f sleutel_api >/dev/null 2>&1 || true
API_ENV=(--env-file "$KEPT"); [ ! -f "$ETC/api.env" ] || API_ENV+=(--env-file "$ETC/api.env")
docker run -d --name sleutel_api --restart unless-stopped --network "$NET" \
  --cap-drop ALL --security-opt no-new-privileges \
  -v sleutel_data:/data \
  "${API_ENV[@]}" -e RUNNER_URL=http://sleutel_runner:8790 -e RUNNER_TOKEN \
  --memory 384m sleutel-api >/dev/null
docker network connect sleutel_internal sleutel_api
sleep 2
docker logs --tail 5 sleutel_api

echo "== nginx: page + /api/ route"
WROTE=0
if [ -f "$CONF/sleutel.conf" ] && [ $WRITE_VHOST = 0 ]; then
  echo "vhost: $CONF/sleutel.conf is kept as it is (--nginx writes it again)"
  grep -q 'location /api/' "$CONF/sleutel.conf" || echo "!! That vhost has no /api/ route: the page cannot reach sleutel_api."
  grep -q 'location /app/' "$CONF/sleutel.conf" || echo "   That vhost has no /app/ route. The page works without it, but browsers then ask for every script again on each visit; --nginx adds the route."
else
WROTE=1
cat > "$CONF/sleutel.conf" <<'NGX'
server {
    listen 80;
    listen [::]:80;
    server_name sleutel.schreiffaut.be sleutel2.schreiffaut.be;
    root /usr/share/nginx/html/sleutel;
    index index.html;

    # Docker's DNS, so nginx still starts when sleutel_api is down.
    resolver 127.0.0.11 valid=30s ipv6=off;

    location /api/ {
        set $sleutel_api http://sleutel_api:8787;
        proxy_pass $sleutel_api;
        proxy_set_header Host $host;
        proxy_http_version 1.1;
        client_max_body_size 100m;
        proxy_read_timeout 300s;
    }
    # Shared chats are public pages (needs a Cloudflare Access "Bypass" app for /share and /icons, see the notes).
    location /share/ {
        set $sleutel_api http://sleutel_api:8787;
        proxy_pass $sleutel_api;
        proxy_set_header Host $host;
        proxy_http_version 1.1;
    }
    location = /sw.js {
        add_header Cache-Control "no-cache";
        add_header Service-Worker-Allowed "/";
        try_files $uri =404;
    }
    location = /manifest.webmanifest {
        default_type application/manifest+json;
        add_header Cache-Control "no-cache";
        try_files $uri =404;
    }
    location /icons/ {
        add_header Cache-Control "public, max-age=604800";
        try_files $uri =404;
    }
    # The scripts of the page. Every version has a folder of its own, so a browser may keep them for good.
    location /app/ {
        add_header Cache-Control "public, max-age=31536000, immutable";
        try_files $uri =404;
    }
    location / {
        add_header Cache-Control "no-cache";
        try_files $uri $uri/ /index.html;
    }
}
NGX
fi
mkdir -p "$HTML/sleutel/icons" "$HTML/sleutel/app"
# The scripts of the page go to a folder named after what is in them, and the page points at that folder. A browser
# that is half-way loading the old page keeps finding the old scripts, and no browser mixes two versions.
APPVER=$(cd "$HERE/web/app" && find . -type f -name '*.js' | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -c1-12)
if [ ! -d "$HTML/sleutel/app/$APPVER" ]; then
  rm -rf "$HTML/sleutel/app/.new"
  cp -R "$HERE/web/app" "$HTML/sleutel/app/.new"
  find "$HTML/sleutel/app/.new" -type d -exec chmod 755 {} + ; find "$HTML/sleutel/app/.new" -type f -exec chmod 644 {} +
  mv "$HTML/sleutel/app/.new" "$HTML/sleutel/app/$APPVER"
fi
touch "$HTML/sleutel/app/$APPVER"
sed -E "s#(href|src)=\"/app/#\1=\"/app/$APPVER/#g" "$HERE/index.html" > "$HTML/sleutel/index.html.new"
grep -q "src=\"/app/$APPVER/main.js\"" "$HTML/sleutel/index.html.new" || { rm -f "$HTML/sleutel/index.html.new"; echo "The page does not load /app/main.js: is $HERE/index.html the page of this version? The old page was left in place."; exit 1; }
chmod 644 "$HTML/sleutel/index.html.new"; mv "$HTML/sleutel/index.html.new" "$HTML/sleutel/index.html"
# Older scripts: the two versions before this one stay for pages that are still open, the rest goes.
ls -1dt "$HTML/sleutel/app"/*/ 2>/dev/null | tail -n +4 | while read -r old; do rm -rf "$old"; done
install -m 644 "$HERE/web/manifest.webmanifest" "$HTML/sleutel/manifest.webmanifest"
install -m 644 "$HERE/web/sw.js" "$HTML/sleutel/sw.js"
install -m 644 "$HERE"/web/icons/*.png "$HTML/sleutel/icons/"
# nginx is only asked to load a configuration that passes its own test. A vhost of this run that it refuses does
# not stay behind: it would keep nginx, and every site on it, from starting the next time.
ngx_test() { NGOUT=$(docker exec "$NGINX" nginx -t 2>&1) && NGOK=1 || NGOK=0; }
ngx_test
if [ $NGOK = 0 ] && [ $WROTE = 1 ] && grep -qF 'socket() [::]:80 failed' <<<"$NGOUT"; then
  echo "vhost: this server has no IPv6, so the vhost listens on IPv4 only"
  sed -i '/listen \[::\]:80;/d' "$CONF/sleutel.conf"
  ngx_test
fi
echo "$NGOUT"
if [ $NGOK = 1 ]; then
  docker exec "$NGINX" nginx -s reload
elif [ $WROTE = 0 ]; then
  echo "!! nginx does not accept its configuration (see above) and was not asked to load it again. This script did not"
  echo "   change that configuration; the new page is in place."
else
  cp -a "$CONF/sleutel.conf" "$BACKUP/sleutel.conf.refused"
  if [ -f "$BACKUP/sleutel.conf" ]; then
    cp -a "$BACKUP/sleutel.conf" "$CONF/sleutel.conf"
    echo "!! nginx does not accept its configuration with the new vhost in it (see above). The vhost from before this"
    echo "   run was put back; the new one is in $BACKUP/sleutel.conf.refused"
  else
    rm -f "$CONF/sleutel.conf"
    echo "nginx does not accept its configuration with the vhost in it (see above), so the vhost was taken away again;"
    echo "a copy is in $BACKUP/sleutel.conf.refused"
    echo "The containers run and the page is in place, but nginx does not serve it yet. Run this script again when what"
    echo "nginx names is solved."
    exit 1
  fi
fi

echo "== checks"
NGIP=$(docker inspect "$NGINX" --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' | awk '{print $1}')
printf 'page:   '; curl -s -H 'Host: sleutel.schreiffaut.be' "http://$NGIP/" | grep -o '<title>[^<]*</title>' | head -1 || echo "no page"
printf 'scripts (should say 200 and javascript): '; curl -s -o /dev/null -w '%{http_code} %{content_type}\n' -H 'Host: sleutel.schreiffaut.be' "http://$NGIP/app/$APPVER/main.js" || true
printf 'health: '; curl -s -H 'Host: sleutel.schreiffaut.be' "http://$NGIP/api/health" || true; echo
printf 'manifest: '; curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: sleutel.schreiffaut.be' "http://$NGIP/manifest.webmanifest" || true
printf 'share route (404 = ok, no such link): '; curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: sleutel.schreiffaut.be' "http://$NGIP/share/aaaaaaaaaaaaaaaaaaaa" || true
printf 'no login must give 401: '; curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: sleutel.schreiffaut.be' "http://$NGIP/api/me" || true
if [ -n "$(docker exec sleutel_api printenv DEV_EMAIL 2>/dev/null || true)" ]; then
  echo "!! sleutel_api runs with DEV_EMAIL: it takes everyone who reaches it for that user, without a login. That is for"
  echo "   testing on your own computer. To take it away, put the line DEV_EMAIL= in $ETC/api.env and run this script again."
fi
# The sandbox, the way the app uses it: through sleutel_api's connection to the runner, as a user of its own.
echo 'sandbox runner:'
docker exec -i sleutel_api node - <<'JS' || echo "  !! the sandbox runner does not work; see: docker logs sleutel_runner"
const url = process.env.RUNNER_URL, headers = { 'content-type': 'application/json', 'x-runner-token': process.env.RUNNER_TOKEN };
const call = async (route, body) => (await fetch(url + route, { method: 'POST', headers, body: JSON.stringify({ owner: 'c0ffee00c0ffee00', ...body }) })).json();
const run = async (env, command) => { const r = await call('/run', { session: 'install-check', command, env }); return String(r.error || r.stdout + r.stderr).trim().replace(/\s+/g, ' '); };
(async () => {
  const st = await call('/status', {});
  if (!st.ok) throw new Error(st.error || 'no answer');
  console.log(`  images: ${st.images.map(i => i.key).join(', ')} | network: ${st.nets.join(', ')} | storage: ${st.storage.join(', ')} | memory per sandbox: up to ${st.limits.memMb} MB`);
  console.log('  a command (should print 1000 42): ' + await run({ id: 'check-none', net: 'none' }, 'id -u; python3 -c "print(6*7)"'));
  console.log(st.nets.includes('limited') ? '  limited network (should print 200 000): ' + await run({ id: 'check-limited', net: 'limited', hosts: ['github.com'] }, 'for h in github.com example.com; do curl -s -m 10 -o /dev/null -w "%{http_code} " https://$h; done')
    : '  !! limited network: not available; see: docker logs sleutel_egress');
  console.log(st.storage.includes('disk') ? '  workspace on disk (should print kept): ' + await run({ id: 'check-disk', net: 'none', storage: 'disk', diskMb: 256 }, 'echo kept > /workspace/f && cat /workspace/f && df -P /workspace | tail -n 1 | grep -q /workspace')
    : '  !! workspaces on disk: not available');
  await call('/stop', { wipe: true });
})().catch(e => { console.log('  !! ' + e.message); process.exitCode = 1; });
JS
printf 'sandbox internet (should say HTTP/..): '; docker run --rm --network $SBXNET --cap-drop ALL sleutel-sandbox curl -sI --max-time 8 https://example.com | head -1 || true
printf 'sandbox cannot reach this VPS (should say blocked): '; docker run --rm --network $SBXNET --cap-drop ALL sleutel-sandbox sh -c "curl -s --max-time 4 http://$NGIP/ >/dev/null && echo REACHABLE-check-firewall || echo blocked"
FREE=$(df -Pm "$(docker info --format '{{.DockerRootDir}}')" | awk 'NR==2 {print $4}')
MINFREE=$(sed -n 's/^MIN_FREE_MB=//p' "$ETC/runner.env" | tail -n 1); MINFREE=${MINFREE:-5120}
echo "free disk for Docker: $FREE MB"
[ "$FREE" -ge $((MINFREE + 2048)) ] 2>/dev/null || echo "!! That is little: no new workspace on disk is made when less than $MINFREE MB is free (MIN_FREE_MB in $ETC/runner.env)."
echo "Done. Open https://sleutel.schreiffaut.be, sign in, and check Settings > Account and Settings > Automation."
