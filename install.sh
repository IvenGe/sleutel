#!/usr/bin/env bash
# Installs Sleutel with sync on the VPS:
#   - container sleutel_api (Node, stores chats/settings per Cloudflare Access e-mail, volume sleutel_data)
#   - new index.html + /api/ route in the existing nginx_schreiffaut_webserver container
# Usage:  bash install.sh <Application Audience (AUD) tag of the "sleutel" Access app>
set -euo pipefail

AUD="${1:-}"
TEAM="https://dailysurvival.cloudflareaccess.com"
NGINX=nginx_schreiffaut_webserver
HERE="$(cd "$(dirname "$0")" && pwd)"

if [ -z "$AUD" ]; then
  echo "Give the AUD tag: Zero Trust > Access > Applications > sleutel > Configure > Overview > Application Audience (AUD) Tag"
  echo "Usage: bash install.sh <AUD>"; exit 1
fi

HTML=$(docker inspect "$NGINX" --format '{{range .Mounts}}{{if eq .Destination "/usr/share/nginx/html"}}{{.Source}}{{end}}{{end}}')
CONF=$(docker inspect "$NGINX" --format '{{range .Mounts}}{{if eq .Destination "/etc/nginx"}}{{.Source}}{{end}}{{end}}')/conf.d
NET=$(docker inspect "$NGINX" --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' | awk '{print $1}')
[ -d "$HTML" ] && [ -d "$CONF" ] && [ -n "$NET" ] || { echo "Could not find the volumes/network of $NGINX"; exit 1; }
echo "nginx html: $HTML"; echo "nginx conf: $CONF"; echo "network:    $NET"

STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP=/root/plugin-updates/sleutel-$STAMP
mkdir -p "$BACKUP"
cp -a "$HTML/sleutel/index.html" "$BACKUP/index.html" 2>/dev/null || true
cp -a "$CONF/sleutel.conf" "$BACKUP/sleutel.conf" 2>/dev/null || true
docker run --rm -v sleutel_data:/data -v "$BACKUP":/b alpine tar czf /b/sleutel_data.tgz -C /data . 2>/dev/null || true
echo "backup:     $BACKUP"

echo "== building sleutel-api image"
docker build -q -t sleutel-api "$HERE/api"

echo "== sandbox computer: image (first time takes a few minutes), network, firewall, runner"
docker build -q -t sleutel-sandbox "$HERE/sandbox"
docker build -q -t sleutel-runner "$HERE/runner"
SBXNET=sleutel_sandbox; SBXSUB=172.31.250.0/24
docker network inspect $SBXNET >/dev/null 2>&1 || docker network create --driver bridge --subnet $SBXSUB \
  -o com.docker.network.bridge.enable_icc=false -o com.docker.network.bridge.name=br-sleutelsbx $SBXNET >/dev/null
SBXSUB=$(docker network inspect $SBXNET --format '{{(index .IPAM.Config 0).Subnet}}')
docker network inspect sleutel_internal >/dev/null 2>&1 || docker network create --internal sleutel_internal >/dev/null
# Firewall: sandboxes may reach the public internet, but not this VPS, other containers or private networks.
cat > /usr/local/sbin/sleutel-sandbox-fw.sh <<FW
#!/bin/sh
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
systemctl daemon-reload; systemctl enable --now sleutel-sandbox-fw.service >/dev/null 2>&1 || /usr/local/sbin/sleutel-sandbox-fw.sh
TOKFILE=/root/.sleutel-runner-token
[ -s $TOKFILE ] || (umask 077; head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' > $TOKFILE)
RTOKEN=$(cat $TOKFILE)
docker rm -f sleutel_runner >/dev/null 2>&1 || true
docker run -d --name sleutel_runner --restart unless-stopped --network sleutel_internal \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -e RUNNER_TOKEN="$RTOKEN" -e SANDBOX_IMAGE=sleutel-sandbox -e SANDBOX_NETWORK=$SBXNET -e SANDBOX_MEM_MB=768 -e MAX_PER_USER=3 -e IDLE_MIN=60 \
  --memory 128m sleutel-runner >/dev/null

echo "== (re)starting container sleutel_api"
docker volume create sleutel_data >/dev/null
docker rm -f sleutel_api >/dev/null 2>&1 || true
docker run -d --name sleutel_api --restart unless-stopped --network "$NET" \
  -v sleutel_data:/data \
  -e CF_TEAM_DOMAIN="$TEAM" -e CF_ACCESS_AUD="$AUD" -e TZ=Europe/Brussels \
  -e RUNNER_URL=http://sleutel_runner:8790 -e RUNNER_TOKEN="$RTOKEN" \
  --memory 384m sleutel-api >/dev/null
docker network connect sleutel_internal sleutel_api
sleep 2
docker logs --tail 5 sleutel_api

echo "== nginx: page + /api/ route"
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
    location / {
        add_header Cache-Control "no-cache";
        try_files $uri $uri/ /index.html;
    }
}
NGX
install -m 644 "$HERE/index.html" "$HTML/sleutel/index.html"
install -m 644 "$HERE/web/manifest.webmanifest" "$HTML/sleutel/manifest.webmanifest"
install -m 644 "$HERE/web/sw.js" "$HTML/sleutel/sw.js"
mkdir -p "$HTML/sleutel/icons" && install -m 644 "$HERE"/web/icons/*.png "$HTML/sleutel/icons/"
docker exec "$NGINX" nginx -t
docker exec "$NGINX" nginx -s reload

echo "== checks"
NGIP=$(docker inspect "$NGINX" --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' | awk '{print $1}')
printf 'page:   '; curl -s -H 'Host: sleutel.schreiffaut.be' "http://$NGIP/" | grep -o '<title>[^<]*</title>' | head -1
printf 'health: '; curl -s -H 'Host: sleutel.schreiffaut.be' "http://$NGIP/api/health"; echo
printf 'manifest: '; curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: sleutel.schreiffaut.be' "http://$NGIP/manifest.webmanifest"
printf 'share route (404 = ok, no such link): '; curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: sleutel.schreiffaut.be' "http://$NGIP/share/aaaaaaaaaaaaaaaaaaaa"
printf 'sandbox runner: '; docker exec sleutel_api wget -qO- http://sleutel_runner:8790/health; echo
printf 'sandbox test (should print 42): '; docker run --rm --network none --read-only --tmpfs /workspace:uid=1000,gid=1000 --cap-drop ALL sleutel-sandbox python3 -c 'print(6*7)'
printf 'sandbox internet (should say HTTP/..): '; docker run --rm --network sleutel_sandbox --cap-drop ALL sleutel-sandbox curl -sI --max-time 8 https://example.com | head -1
printf 'sandbox cannot reach this VPS (should say blocked): '; docker run --rm --network sleutel_sandbox --cap-drop ALL sleutel-sandbox sh -c "curl -s --max-time 4 http://$NGIP/ >/dev/null && echo REACHABLE-check-firewall || echo blocked"
printf 'no login must give 401: '; curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: sleutel.schreiffaut.be' "http://$NGIP/api/me"
echo "Done. Open https://sleutel.schreiffaut.be, sign in, and check Settings > Account."
