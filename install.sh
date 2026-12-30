#!/usr/bin/env bash
# Installs or updates Sleutel on the VPS:
#   sleutel_api      chats, settings and projects per Cloudflare Access e-mail (volume sleutel_data), and a copy of
#                    them each night (volume sleutel_backups; README: "Nightly copy of the data")
#   sleutel_runner   runs the model's commands in sandbox containers; the only one with the Docker socket
#   sleutel_egress   the way out for sandboxes with a limited network: only the hosts on their list
#   sandbox images   sleutel-sandbox ("base") and sleutel-sandbox-dev ("dev": Go, Node.js 22, PostgreSQL 16)
#   the page, and the nginx vhost when there is none yet, in the nginx_schreiffaut_webserver container
#   sleutel-update   the automatic updates from GitHub, run by the timer sleutel-update.timer (README: "Updates
#                    from GitHub")
#
# Usage:  bash install.sh [AUD] [--nginx] [--no-dev] [--auto-update=hourly|daily|off]
#         bash install.sh --page
#   AUD       Application Audience (AUD) tag of the "sleutel" Access app. Only needed the first time: after that
#             it is taken from the running sleutel_api, like everything else that container was given by hand
#             (SITE_ANTHROPIC_KEY, ALLOWED_EMAILS, ...).
#   --nginx   write the nginx vhost again. Without it an existing vhost is left alone, so what was added to it
#             by hand stays. (The old one is backed up either way.)
#   --no-dev  do not build the Development sandbox image (about 1 GB). Environments that pick it then say so.
#   --auto-update=hourly|daily|off
#             how often this server fetches the newest version from GitHub and installs it by itself: every hour,
#             every day at about 04:00, or never. Without it, what the last run set stays (every hour the first
#             time).
#   --page    install the page and nothing else: its scripts, index.html, the icons, the manifest and the service
#             worker. No image is built and no container is touched. For a change of the front end alone. The
#             automatic updates are left as they are.
#
# Optional settings, one NAME=value per line, read when the file exists:
#   /etc/sleutel/api.env      for sleutel_api
#   /etc/sleutel/runner.env   for sleutel_runner: the limits of the sandboxes (made on the first run)
#   /etc/sleutel/update.env   for sleutel-update (made on the first run; this script sets INSTALL_ARGS and HTML in
#                             it on every run, and WHEN when it is given --auto-update)
#
# While sleutel-update or another run of this script works, this script does nothing: they take turns.
# What this script installed is written down at its end, also when a check failed, in
# /var/lib/sleutel/update/installed: the commit of the checkout it runs from (+local when what it installs has
# changes of its own there).
#
# What runs is not removed before its replacement works. The images are built, the settings are tried on them and
# the data is copied first. Then the old containers are set aside, the new ones are started and asked whether they
# answer, and only after that the old ones go. When a new one does not answer, the old ones come back.
# The last line is "Done." when every check passed; otherwise it says FAILED and the exit status is 1.
set -euo pipefail

AUD=""; WRITE_VHOST=0; DEV=1; PAGE_ONLY=0; AUTO=""
for a in "$@"; do
  case "$a" in
    --nginx) WRITE_VHOST=1 ;;
    --no-dev) DEV=0 ;;
    --page) PAGE_ONLY=1 ;;
    --auto-update=hourly|--auto-update=daily|--auto-update=off) AUTO=${a#*=} ;;
    --auto-update|--auto-update=*) echo "--auto-update takes hourly, daily or off, as in --auto-update=daily. See: bash install.sh --help"; exit 1 ;;
    -h|--help) sed -n '2,/^set -euo/{/^set -euo/d;s/^# \{0,1\}//;p}' "$0"; exit 0 ;;
    -*) echo "Unknown option $a. See: bash install.sh --help"; exit 1 ;;
    *) AUD="$a" ;;
  esac
done
if [ $PAGE_ONLY = 1 ] && { [ -n "$AUD" ] || [ $WRITE_VHOST = 1 ] || [ $DEV = 0 ] || [ -n "$AUTO" ]; }; then
  echo "--page installs the page and nothing else: give it without an AUD tag and without another option."; exit 1
fi
[ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }

# For the tests of this script (test/install): what it writes on this machine then goes under that folder, so
# that it can run next to stand-ins for docker and curl. On a server this is not set.
ROOT=${SLEUTEL_TEST_ROOT:-}
[ -z "$ROOT" ] || echo "TEST RUN: everything this script writes on this machine goes under $ROOT"

# One at a time: sleutel-update takes the same lock, and runs this script with SLEUTEL_UPDATE_HELD=1 while it holds
# it. The lock goes when this script ends, however it ends.
LOCK=$ROOT/run/sleutel-update.lock
if [ "${SLEUTEL_UPDATE_HELD:-}" != 1 ] && command -v flock >/dev/null; then
  mkdir -p "${LOCK%/*}"
  exec 9>>"$LOCK"
  flock -n 9 || { echo "sleutel-update (the automatic update) or another run of install.sh runs now, so this run does nothing. Run it again when that is done; sleutel-update --status says what an update did."; exit 1; }
fi

TEAM="https://dailysurvival.cloudflareaccess.com"
SITE=sleutel.schreiffaut.be
NGINX=nginx_schreiffaut_webserver
HERE="$(cd "$(dirname "$0")" && pwd)"
ETC=$ROOT/etc/sleutel
EGRESS=$ROOT/var/lib/sleutel/egress       # shared by the runner, the egress proxy and the sandboxes with a limited network
BACKUPS=$ROOT/root/plugin-updates
SOCK=$ROOT/var/run/docker.sock
FW=$ROOT/usr/local/sbin/sleutel-sandbox-fw.sh
SBXNET=sleutel_sandbox; SBXSUB=172.31.250.0/24
PARTS="sleutel_egress sleutel_runner sleutel_api"      # the containers of Sleutel, in the order they are started
UPD=$ROOT/var/lib/sleutel/update          # sleutel-update's own: what runs (installed), its clone, its status, its logs
UPDATER=$ROOT/usr/local/sbin/sleutel-update

# git in the checkout this script runs from. It only reads, and that checkout may belong to another user than root.
hgit() { git -c safe.directory='*' -c core.fsmonitor=false -C "$HERE" "$@"; }
# The commit of that checkout, for sleutel-update and for the page; nothing when this folder is not a git checkout of
# its own (a copy). +local when what this script installs (api/, runner/, sandbox/, web/, index.html, install.sh,
# update.sh, and clients/VERSION, the client version the API's image is built with) has changes there that are not in
# that commit; another file, such as the log of a run, does not count.
here_commit() {
  local c st
  unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_NAMESPACE
  command -v git >/dev/null || return 0
  [ "$(hgit rev-parse --show-toplevel 2>/dev/null)" = "$(cd "$HERE" && pwd -P)" ] || return 0
  c=$(hgit rev-parse --verify -q 'HEAD^{commit}' 2>/dev/null) || return 0
  st=$(GIT_OPTIONAL_LOCKS=0 hgit status --porcelain --untracked-files=all -- api runner sandbox web index.html install.sh update.sh clients/VERSION 2>/dev/null) || st=unknown
  [ -z "$st" ] || c="$c+local"
  printf '%s' "$c"
}
COMMIT=$(here_commit)

# ------------------------------------------------------------------------------------------------ nginx and the page

# Where nginx keeps its pages and its configuration, and the network it is on.
find_nginx() {
  docker container inspect "$NGINX" >/dev/null 2>&1 || { echo "There is no container $NGINX on this server. Sleutel is served by that nginx, so nothing was changed."; exit 1; }
  HTML=$(docker inspect "$NGINX" --format '{{range .Mounts}}{{if eq .Destination "/usr/share/nginx/html"}}{{.Source}}{{end}}{{end}}')
  CONF=$(docker inspect "$NGINX" --format '{{range .Mounts}}{{if eq .Destination "/etc/nginx"}}{{.Source}}{{end}}{{end}}')/conf.d
  NET=$(docker inspect "$NGINX" --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' | awk '{print $1}')
  [ -d "$HTML" ] && [ -d "$CONF" ] && [ -n "$NET" ] || { echo "Could not find the volumes/network of $NGINX"; exit 1; }
}

# What an existing vhost lacks. It is never changed without --nginx, so this only tells.
vhost_notes() {
  grep -q 'location /api/' "$CONF/sleutel.conf" || echo "!! That vhost has no /api/ route: the page cannot reach sleutel_api."
  grep -q 'location /app/' "$CONF/sleutel.conf" || echo "   That vhost has no /app/ route. The page works without it, but browsers then ask for every script again on each visit; --nginx adds the route."
}

# The page: its scripts, index.html, the icons, the manifest and the service worker.
# The scripts go to a folder named after what is in them and in index.html (the CSS of the page is there: a page that
# is open hears of a new version by that name), and the page points at that folder. A browser that is
# half-way loading the old page keeps finding the old scripts, and no browser mixes two versions.
install_page() {
  local old
  mkdir -p "$HTML/sleutel/icons" "$HTML/sleutel/app"
  APPVER=$( { (cd "$HERE/web/app" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum); sha256sum < "$HERE/index.html"; } | sha256sum | cut -c1-12)
  # A page that does not load the scripts is refused before anything is copied: no folder of it stays behind.
  sed -E "s#(href|src)=\"/app/#\1=\"/app/$APPVER/#g" "$HERE/index.html" > "$HTML/sleutel/index.html.new"
  grep -q "src=\"/app/$APPVER/main.js\"" "$HTML/sleutel/index.html.new" || { rm -f "$HTML/sleutel/index.html.new"; echo "The page does not load /app/main.js: is $HERE/index.html the page of this version? The old page was left in place."; exit 1; }
  if [ ! -d "$HTML/sleutel/app/$APPVER" ]; then
    rm -rf "$HTML/sleutel/app/.new"
    cp -R "$HERE/web/app" "$HTML/sleutel/app/.new"
    find "$HTML/sleutel/app/.new" -type d -exec chmod 755 {} + ; find "$HTML/sleutel/app/.new" -type f -exec chmod 644 {} +
    mv "$HTML/sleutel/app/.new" "$HTML/sleutel/app/$APPVER"
  fi
  touch "$HTML/sleutel/app/$APPVER"
  chmod 644 "$HTML/sleutel/index.html.new"; mv "$HTML/sleutel/index.html.new" "$HTML/sleutel/index.html"
  # What runs now, for the page (Settings > General > This app): the version of its scripts and the commit.
  printf '{"app": "%s", "commit": %s, "at": "%s"}\n' "$APPVER" "$([ -n "$COMMIT" ] && printf '"%s"' "$COMMIT" || echo null)" \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$HTML/sleutel/version.json.new"
  chmod 644 "$HTML/sleutel/version.json.new"; mv "$HTML/sleutel/version.json.new" "$HTML/sleutel/version.json"
  # Older scripts: the two versions before this one stay for pages that are still open, the rest goes.
  ls -1dt "$HTML/sleutel/app"/*/ 2>/dev/null | tail -n +4 | while read -r old; do rm -rf "$old"; done
  install -m 644 "$HERE/web/manifest.webmanifest" "$HTML/sleutel/manifest.webmanifest"
  install -m 644 "$HERE/web/sw.js" "$HTML/sleutel/sw.js"
  install -m 644 "$HERE"/web/icons/*.png "$HTML/sleutel/icons/"
  echo "page: version $APPVER in $HTML/sleutel"
}

# ------------------------------------------------------------------------------------------------------- the checks

# Every check says ok or FAILED. One that failed is remembered: the run then does not end with "Done.".
FAILED=()
ok() { echo "  ok      $1"; }
bad() { echo "  FAILED  $1"; FAILED+=("$1"); }
# What nginx answers for the site, asked from this server.
web() { curl -s -m 10 -H "Host: $SITE" "$@" || true; }

check_page() {
  local got
  NGIP=$(docker inspect "$NGINX" --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' | awk '{print $1}')
  got=$(web "http://$NGIP/")
  if grep -qF "src=\"/app/$APPVER/main.js\"" <<<"$got"; then ok "page: nginx serves the page of this version"
  else bad "page: nginx does not serve the page of this version (look at: curl -H 'Host: $SITE' http://$NGIP/)"; fi
  got=$(web -o /dev/null -w '%{http_code} %{content_type}' "http://$NGIP/app/$APPVER/main.js")
  case "$got" in "200 "*javascript*) ok "scripts: $got" ;; *) bad "scripts: /app/$APPVER/main.js gives \"$got\" instead of 200 and javascript" ;; esac
  got=$(web -o /dev/null -w '%{http_code}' "http://$NGIP/manifest.webmanifest")
  if [ "$got" = 200 ]; then ok "manifest: 200"; else bad "manifest: /manifest.webmanifest gives $got instead of 200"; fi
  got=$(web -o /dev/null -w '%{http_code}' "http://$NGIP/sw.js")
  if [ "$got" = 200 ]; then ok "service worker: 200"; else bad "service worker: /sw.js gives $got instead of 200"; fi
}

check_api() {
  local got
  got=$(web "http://$NGIP/api/health")
  if [[ "$got" == *'"ok":true'* ]]; then ok "health: $got"; else got=${got:0:60}; bad "health: the API does not answer through nginx (it said: ${got:-nothing})"; fi
  got=$(web -o /dev/null -w '%{http_code}' "http://$NGIP/share/aaaaaaaaaaaaaaaaaaaa")
  if [ "$got" = 404 ]; then ok "share route: 404 for a link that does not exist"
  else bad "share route: a link that does not exist gives $got instead of 404 (has the vhost a /share/ route? --nginx writes the vhost again)"; fi
  got=$(web -o /dev/null -w '%{http_code}' "http://$NGIP/api/me")
  if [ "$got" = 401 ]; then ok "sign-in: without a login the API answers 401"; else bad "sign-in: without a login the API must answer 401, and it answers $got"; fi
  if [ -n "$(docker exec sleutel_api printenv DEV_EMAIL 2>/dev/null || true)" ]; then
    echo "!! sleutel_api runs with DEV_EMAIL: it takes everyone who reaches it for that user, without a login. That is for"
    echo "   testing on your own computer. To take it away, put the line DEV_EMAIL= in $ETC/api.env and run this script again."
  fi
  # Whether everyone who can sign in may use Claude without a key of their own (README: "Claude included"). The page
  # tries a hand-made /anthropic/ route of the vhost first, and the API's own road (SITE_ANTHROPIC_KEY) after it.
  if grep -qE '^[[:space:]]*location[[:space:]]+/anthropic/' "$CONF/sleutel.conf" 2>/dev/null; then
    echo "  Claude: included through the hand-made /anthropic/ route of the vhost (the page uses it before SITE_ANTHROPIC_KEY)"
    # That route passes by the API, where what each person spends is counted and held to SITE_ANTHROPIC_LIMIT.
    echo "          not counted and not limited: take it out to count and limit Claude (README: Claude included)"
  elif [ -n "$(docker exec sleutel_api printenv SITE_ANTHROPIC_KEY 2>/dev/null || true)" ]; then
    echo "  Claude: included for everyone who can sign in, with the key of the site (SITE_ANTHROPIC_KEY)"
  else
    echo "  Claude: not included; everyone needs an Anthropic key of their own (to include it, see \"Claude included\" in the README)"
  fi
}

# The sandbox, the way the app uses it: through sleutel_api's connection to the runner, as a user of its own.
check_sandbox() {
  local got disk free minfree
  disk=$(sed -n 's/^MAX_DISK_MB=//p' "$ETC/runner.env" | tail -n 1)
  echo 'sandbox runner:'
  docker exec -i -e DISK_OFF="$([ "$disk" = 0 ] && echo 1 || true)" sleutel_api node - <<'JS' || bad "sandbox: the sandbox computer does not work as it should (see the lines above, and: docker logs sleutel_runner)"
const url = process.env.RUNNER_URL, headers = { 'content-type': 'application/json', 'x-runner-token': process.env.RUNNER_TOKEN };
const call = async (route, body) => (await fetch(url + route, { method: 'POST', headers, body: JSON.stringify({ owner: 'c0ffee00c0ffee00', ...body }) })).json();
const run = async (env, command) => { const r = await call('/run', { session: 'install-check', command, env }); return String(r.error || r.stdout + r.stderr).trim().replace(/\s+/g, ' '); };
// One line per thing that was tried: what came out, and what should have come out when that differs.
const tried = (what, got, want) => { if (got !== want) process.exitCode = 1; console.log(`  ${got === want ? 'ok    ' : 'FAILED'}  ${what}: ${got}${got === want ? '' : ` (it should be: ${want})`}`); };
(async () => {
  const st = await call('/status', {});
  if (!st.ok) throw new Error(st.error || 'the runner gave no answer');
  console.log(`  images: ${st.images.map(i => i.key).join(', ')} | network: ${st.nets.join(', ')} | storage: ${st.storage.join(', ')} | memory per sandbox: up to ${st.limits.memMb} MB`);
  tried('a command, as user 1000', await run({ id: 'check-none', net: 'none' }, 'id -u; python3 -c "print(6*7)"'), '1000 42');
  if (st.nets.includes('limited')) tried('limited network (github.com is on the list, example.com is not)', await run({ id: 'check-limited', net: 'limited', hosts: ['github.com'] }, 'for h in github.com example.com; do curl -s -m 10 -o /dev/null -w "%{http_code} " https://$h; done'), '200 000');
  else tried('limited network', 'not available (see: docker logs sleutel_egress)', 'available');
  if (st.storage.includes('disk')) tried('workspace on disk', await run({ id: 'check-disk', net: 'none', storage: 'disk', diskMb: 256 }, 'echo kept > /workspace/f && cat /workspace/f && df -P /workspace | tail -n 1 | grep -q /workspace'), 'kept');
  else if (process.env.DISK_OFF) console.log('  workspaces on disk: turned off (MAX_DISK_MB=0)');
  else tried('workspaces on disk', 'not available', 'available');
  await call('/stop', { wipe: true });
})().catch(e => { console.log('  FAILED  ' + e.message); process.exitCode = 1; });
JS
  got=$(docker run --rm --network $SBXNET --cap-drop ALL sleutel-sandbox curl -sI --max-time 8 https://example.com 2>/dev/null | head -n 1 | tr -d '\r' || true)
  case "$got" in HTTP/*) ok "sandbox internet: $got" ;; *) bad "sandbox internet: a container on the sandbox network cannot reach https://example.com" ;; esac
  got=$(docker run --rm --network $SBXNET --cap-drop ALL sleutel-sandbox sh -c "curl -s --max-time 4 http://$NGIP/ >/dev/null && echo reachable || echo blocked" 2>/dev/null || true)
  if [ "$got" = blocked ]; then ok "firewall: a sandbox cannot reach this server"
  else bad "firewall: a sandbox must not reach nginx on this server, and the check says \"$got\" (look at the rules of $FW)"; fi
  free=$(df -Pm "$(docker info --format '{{.DockerRootDir}}')" | awk 'NR==2 {print $4}' || true)
  minfree=$(sed -n 's/^MIN_FREE_MB=//p' "$ETC/runner.env" | tail -n 1); minfree=${minfree:-5120}
  echo "free disk for Docker: $free MB"
  [ "$free" -ge $((minfree + 2048)) ] 2>/dev/null || echo "!! That is little: no new workspace on disk is made when less than $minfree MB is free (MIN_FREE_MB in $ETC/runner.env)."
}

# What runs now, written down for sleutel-update, which updates from it: the commit of this checkout, or nothing
# when that is not known. --page does not write it: beside the page, what ran before still runs.
record_installed() {
  local tmp
  mkdir -p "$UPD" || return 1
  # Run by hand, this run chose what runs: a way back to the version before that sleutel-update did not finish (see
  # update.sh, back_again) is not done after it.
  [ "${SLEUTEL_UPDATE_HELD:-}" = 1 ] || rm -f "$UPD/back"
  if [ -z "$COMMIT" ]; then rm -f "$UPD/installed"; return; fi
  tmp=$(mktemp "$UPD/.installed.XXXXXX") || return 1
  { printf '%s\n' "$COMMIT" > "$tmp" && chmod 644 "$tmp" && mv -f "$tmp" "$UPD/installed"; } || { rm -f "$tmp"; return 1; }
}

# The last line of a run: "Done." only when every check passed. What this run installed runs, also when a check
# failed, so it is written down first.
finish() {
  [ $PAGE_ONLY = 1 ] || record_installed \
    || echo "!! What runs could not be written down in $UPD/installed: sleutel-update takes the version before for it."
  if [ ${#FAILED[@]} -gt 0 ]; then
    echo "FAILED: ${#FAILED[@]} of the checks above did not pass (the lines that say FAILED). What was installed stays in place."
    exit 1
  fi
  echo "Done. $1"
}

# ------------------------------------------------------------------------------------- replacing what runs, safely

ASIDE=()       # containers of the version before this run that are set aside: stopped, and named <name>_old
STARTED=()     # containers this run started in their place
GOING=()       # set-aside containers that are being removed because the new ones work: from then on nothing is put back
# Ctrl-C, a terminal that goes away, kill, and a reader of the output that goes away (bash install.sh | tee log):
# the script then ends the way it ends for a command that fails, through on_exit below.
heed_signals() { trap 'exit 129' HUP; trap 'exit 130' INT; trap 'exit 143' TERM; trap 'exit 141' PIPE; }
exists() { docker container inspect "$1" >/dev/null 2>&1; }
# Asks a container, from inside it, whether its server answers. A server that takes the connection and then says
# nothing would keep fetch waiting for minutes, with the containers from before stopped all that time.
asks() { docker exec "$1" node -e "fetch($2, { signal: AbortSignal.timeout(3000) }).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))" >/dev/null 2>&1; }

# Does this container do its work? The proxy shows it by keeping the file .alive in its folder fresh (the runner
# looks at the same file); the runner and the API by answering on their own port.
answers() {
  case "$1" in
    sleutel_egress) [ $(( $(date +%s) - $(stat -c %Y "$EGRESS/.alive" 2>/dev/null || echo 0) )) -lt 10 ] ;;
    sleutel_runner) asks sleutel_runner '"http://127.0.0.1:" + (process.env.PORT || 8790) + "/health"' ;;
    sleutel_api) asks sleutel_api '"http://127.0.0.1:" + (process.env.PORT || 8787) + "/api/health"' ;;
  esac
}
# Waits until a container that was just started does its work. It gives up at once when the container stopped by
# itself (Docker then starts it again and again), and after the given number of seconds otherwise: of tries, and of
# the clock, since one try can take a few seconds.
wait_for() {
  local i end=$((SECONDS + $2))
  for ((i = 0; i < $2 && SECONDS < end; i++)); do
    ! answers "$1" || return 0
    [ "$(docker inspect "$1" --format '{{.State.Status}} {{.RestartCount}}' 2>/dev/null)" = "running 0" ] || break
    sleep 1
  done
  answers "$1"
}

# The new containers must show that they work: each one by itself, and the API also that it reaches the runner.
# $1 and $2: how many seconds the proxy and the two others get. Afterwards BROKEN names the one that does not work
# (empty when all do) and WHY says what was seen.
accept() {
  BROKEN=""; WHY=""
  if ! wait_for sleutel_egress "$1"; then BROKEN=sleutel_egress; WHY="the egress proxy does not keep $EGRESS/.alive fresh, so it does not run as it should"
  elif ! wait_for sleutel_runner "$2"; then BROKEN=sleutel_runner; WHY="the runner does not answer on its port"
  elif ! wait_for sleutel_api "$2"; then BROKEN=sleutel_api; WHY="the API does not answer on its port"
  elif ! asks sleutel_api 'process.env.RUNNER_URL + "/health"'; then BROKEN=sleutel_runner; WHY="the API cannot reach the runner (network sleutel_internal)"
  fi
  [ -z "$BROKEN" ]
}

# Sets the containers that run aside. They keep everything they have; they only stop and get another name.
set_aside() {
  local c
  for c in $PARTS; do
    exists "$c" || continue
    ASIDE+=("$c"); docker rename "$c" "${c}_old"      # written down first: a run that stops right here still puts it back
  done
  [ ${#ASIDE[@]} -eq 0 ] || docker stop -t 1 "${ASIDE[@]/%/_old}" >/dev/null
  rm -f "$EGRESS/.alive"      # the next one to make this file is the new proxy
}

# Undoes a replacement: the new containers go, the old ones get their names back and are started. nginx is told to
# look the containers up again; it would send requests to the address of the one that is gone for half a minute.
# This is not left half done: a second Ctrl-C or a terminal that goes away does not stop it. It can be done again
# over what an earlier try left (a container that has its name back already is only started).
put_back() {
  local c
  trap '' HUP INT TERM PIPE
  [ ${#STARTED[@]} -eq 0 ] || docker rm -f "${STARTED[@]}" >/dev/null 2>&1 || true
  [ ${#ASIDE[@]} -gt 0 ] || echo "   the new containers were taken away again; there were none before"
  for c in "${ASIDE[@]}"; do
    if { ! exists "${c}_old" || docker rename "${c}_old" "$c"; } && docker start "$c" >/dev/null; then echo "   $c: the one from before is running again"
    else echo "!! $c could not be put back. It is still there as ${c}_old; try: docker rename ${c}_old $c && docker start $c"; fi
  done
  ASIDE=(); STARTED=()
  docker exec "$NGINX" nginx -s reload >/dev/null 2>&1 || true
  heed_signals
}

# The new containers work, so the ones from before go. Once their removal has begun, nothing is put back: a run that
# is stopped half-way through it would otherwise take the new ones away while some old ones are gone already, and
# leave nothing running. So they come off the lists of what is put back first, and a run that stops now leaves the new
# ones as they are; the next run removes what is left of the old ones (recover).
let_go() {
  local left
  GOING=("${ASIDE[@]/%/_old}")      # one step: on_exit looks at this list before the two below
  ASIDE=(); STARTED=()
  if [ ${#GOING[@]} -gt 0 ] && ! docker rm -f "${GOING[@]}" >/dev/null 2>&1; then
    left=$(there "${GOING[@]}" | tr '\n' ' ')
    GOING=()
    [ -n "$left" ] || return 0
    echo "!! The containers from before could not all be removed. What is left of them is stopped (${left% })."
    return 1
  fi
  GOING=()
}
# Those of the given containers that are there.
there() { local c; for c in "$@"; do ! exists "$c" || echo "$c"; done; }

# A run that was cut off while it replaced the containers (the server went down, the shell was killed) left the old
# ones set aside. That is settled first: when the new ones of that run all work the old ones go, as that run would
# have done; otherwise the old ones come back.
recover() {
  local c
  for c in $PARTS; do ! exists "${c}_old" || ASIDE+=("$c"); done
  [ ${#ASIDE[@]} -gt 0 ] || return 0
  echo "== an earlier run was cut off while it replaced the containers"
  if exists sleutel_egress && exists sleutel_runner && exists sleutel_api && accept 0 0; then
    # Those old ones would be in the way of this run's own setting aside, so the run does not go on without that.
    let_go || { echo "   The new containers of that run work. Remove what is left of the old ones by hand (docker rm -f), then run this script again."; exit 1; }
    echo "   the new containers of that run work; the old ones it had set aside are removed"
  else
    for c in "${ASIDE[@]}"; do ! exists "$c" || STARTED+=("$c"); done
    put_back
    # One that had its name back already when that run was cut off may still be stopped.
    for c in $PARTS; do ! exists "$c" || docker start "$c" >/dev/null 2>&1 || true; done
  fi
}

# Docker is asked to take the settings before anything that runs is touched. It refuses a file with a line it cannot
# read (export NAME=value, NAME = value), and that must not come out after the old container has stopped.
try_settings() {
  local what=$1 image=$2 out; shift 2
  out=$(docker run --rm --network none "${@/#/--env-file=}" --entrypoint node "$image" -e 0 2>&1) && return 0
  echo "Docker does not take the settings for $what:"
  sed -n '/./{s/^/   /;p;q}' <<<"$out"
  echo "In $ETC/api.env and $ETC/runner.env every line is NAME=value, without \"export\" and without spaces around the =."
  echo "Nothing was changed: what ran before this run still runs."
  exit 1
}

# Is this a copy of the data that can be read back? An archive that was cut off is not: an older version of this
# script wrote it in place, also when tar stopped half-way. Without gzip on this machine, one that is not empty counts.
whole_copy() { [ -s "$1" ] && { ! command -v gzip >/dev/null || gzip -t "$1" 2>/dev/null; }; }

# Of older backups only what cannot be made again is kept. The newest five copies of the data that can be read back
# stay whole, and so does every backup after the oldest of those five (a run that stopped before it copied the data
# leaves a small one, and an archive that was cut off is no copy; neither may push a copy of the data out). Of the
# backups before those, the data, the page and the settings go; a copy of a vhost stays when it differs from the one
# in use, because it may hold what was added to it by hand. Half a copy that a run left when it was killed goes too.
prune_backups() {
  local d n=0
  ls -1d "$BACKUPS"/sleutel-[0-9]*-[0-9]*/ 2>/dev/null | LC_ALL=C sort -r | while read -r d; do
    rm -f "$d"sleutel_data.tgz.part
    if [ $n -lt 5 ]; then ! whole_copy "$d"sleutel_data.tgz || n=$((n + 1)); continue; fi
    rm -f "$d"sleutel_data.tgz "$d"index.html "$d"api.env "$d"sleutel.conf.refused
    [ ! -f "$d"sleutel.conf ] || ! cmp -s "$d"sleutel.conf "$CONF/sleutel.conf" || rm -f "$d"sleutel.conf
    rmdir "$d" 2>/dev/null || true
  done || true
}

# When this script stops half-way, what it set aside comes back. The settings it read never stay behind in /tmp, and
# half a copy of the data does not stay behind in the backup.
KEPT=""; PART=""
on_exit() {
  local left
  set +e; trap '' HUP INT TERM PIPE
  [ -z "$KEPT" ] || rm -f "$KEPT"
  [ -z "$PART" ] || rm -f "$PART"
  if [ ${#GOING[@]} -gt 0 ]; then
    left=$(there "${GOING[@]}" | tr '\n' ' ')
    echo "!! This run stopped while it removed the containers from before. The new ones run."
    [ -z "$left" ] || echo "   What is left of the old ones is stopped (${left% }); the next run of this script removes it."
  elif [ ${#ASIDE[@]} -gt 0 ] || [ ${#STARTED[@]} -gt 0 ]; then
    echo "!! The containers could not be replaced. That is undone:"
    put_back
  fi
}
trap on_exit EXIT
heed_signals
# A command that fails where this script has no words for it: say at least where it stopped.
on_err() { [ "$BASHPID" != "$$" ] || echo "!! install.sh stopped: line $2 did not work (exit status $1)."; }
set -E; trap 'on_err $? $LINENO' ERR

# ------------------------------------------------------------------------------------------------- the page only

if [ $PAGE_ONLY = 1 ]; then
  find_nginx
  echo "nginx html: $HTML"
  [ -f "$CONF/sleutel.conf" ] || { echo "--page is for a server that has Sleutel already. There is no vhost $CONF/sleutel.conf: run this script without --page first."; exit 1; }
  echo "== the page only: no image is built and no container is touched"
  install_page
  vhost_notes
  echo "== checks"
  check_page
  finish "The next visit to https://$SITE gets this page; a page that is open keeps its scripts until it is loaded again."
  exit 0
fi

# ---------------------------------------------------------------------------------------- everything: what is there

recover

# What the running sleutel_api was started with, without what its image sets and what this script sets itself.
KEPT=$(mktemp); chmod 600 "$KEPT"
FROM="the running sleutel_api"
if exists sleutel_api; then
  envs() { docker inspect "$1" --format '{{range .Config.Env}}{{println .}}{{end}}' 2>/dev/null | grep -E '^[A-Za-z_][A-Za-z0-9_]*=' || true; }
  # A name that was given twice has its last value, and one that was made empty (NAME= in api.env) is not kept.
  last() { awk -F= '{ if (!($1 in v)) order[++n] = $1; v[$1] = $0 } END { for (i = 1; i <= n; i++) if (v[order[i]] != order[i] "=") print v[order[i]] }'; }
  envs sleutel_api | last | grep -vxF -f <(envs "$(docker inspect sleutel_api --format '{{.Image}}')"; echo 'PATH=') \
    | grep -vE '^(PATH|HOSTNAME|HOME|NODE_VERSION|YARN_VERSION|RUNNER_URL|RUNNER_TOKEN|SITE_ANTHROPIC_LIMITS_FILE|BACKUP_DIR)=' > "$KEPT" || true
else
  # No container to ask (it was removed by hand, or by a run of an older version of this script that failed): the
  # copy that the last run kept of these settings is used, so that the AUD tag, the list of allowed addresses and
  # the keys do not silently go missing.
  LAST=$(ls -1d "$BACKUPS"/sleutel-[0-9]*-[0-9]*/api.env 2>/dev/null | LC_ALL=C sort | tail -n 1 || true)
  if [ -n "$LAST" ]; then
    cat "$LAST" > "$KEPT"; FROM="that copy"
    echo "settings:   there is no sleutel_api container; its settings are taken from the copy an earlier run kept, $LAST"
  fi
fi
kept() { sed -n "s/^$1=//p" "$KEPT" | head -n 1; }
[ -n "$AUD" ] || AUD=$(kept CF_ACCESS_AUD)
if [ -z "$AUD" ]; then
  echo "Give the AUD tag: Zero Trust > Access > Applications > sleutel > Configure > Overview > Application Audience (AUD) Tag"
  echo "Usage: bash install.sh <AUD> [--nginx] [--no-dev] [--auto-update=hourly|daily|off]"; exit 1
fi
sed -i '/^CF_ACCESS_AUD=/d' "$KEPT"; echo "CF_ACCESS_AUD=$AUD" >> "$KEPT"
[ -n "$(kept CF_TEAM_DOMAIN)" ] || echo "CF_TEAM_DOMAIN=$TEAM" >> "$KEPT"
[ -n "$(kept TZ)" ] || echo "TZ=Europe/Brussels" >> "$KEPT"
KEEPS=$(sed 's/=.*//' "$KEPT" | grep -vE '^(CF_ACCESS_AUD|CF_TEAM_DOMAIN|TZ)$' | tr '\n' ' ' || true)

find_nginx
echo "nginx html: $HTML"; echo "nginx conf: $CONF"; echo "network:    $NET"
[ -z "$KEEPS" ] || echo "kept from $FROM: $KEEPS"

# What is small is copied now. The settings of sleutel_api are among it: some exist nowhere but in that container.
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP=$BACKUPS/sleutel-$STAMP
mkdir -p "$BACKUP"; chmod 700 "$BACKUP"
[ ! -f "$HTML/sleutel/index.html" ] || cp -a "$HTML/sleutel/index.html" "$BACKUP/index.html"
[ ! -f "$CONF/sleutel.conf" ] || cp -a "$CONF/sleutel.conf" "$BACKUP/sleutel.conf"
install -m 600 "$KEPT" "$BACKUP/api.env"

install -d -m 755 "$ROOT/var/lib/sleutel" "$ETC"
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

# -------------------------------------------------------------- everything: what can go wrong, before a thing is touched

# Everything is built before a running container is touched: a build that fails leaves the old version running.
echo "== building the images (the sandbox images take several minutes the first time)"
# No build attestations: with them, Docker's containerd image store gives an image that is built again without a
# change a new ID every time, and stores the layers of the image that is built on top of it again.
export BUILDX_NO_DEFAULT_ATTESTATIONS=1
# The version of the Sleutel client this checkout goes with goes into the API's image (api/Dockerfile), never into a
# setting of its container: what the running sleutel_api was given is kept for the next one.
CLIENT_VERSION=$(head -n 1 "$HERE/clients/VERSION" 2>/dev/null | tr -cd '0-9a-z.' || true)
docker build -q -t sleutel-api --build-arg CLIENT_VERSION="${CLIENT_VERSION:-none}" "$HERE/api" >/dev/null
docker build -q -t sleutel-runner "$HERE/runner" >/dev/null
docker build -q -t sleutel-sandbox "$HERE/sandbox" >/dev/null
if [ $DEV = 1 ]; then
  docker build -q -t sleutel-sandbox-dev "$HERE/sandbox/dev" >/dev/null \
    || echo "!! The Development image could not be built. The rest goes on; an environment that uses it will say that it is missing."
fi

API_FILES=("$KEPT"); [ ! -f "$ETC/api.env" ] || API_FILES+=("$ETC/api.env")
try_settings sleutel_api sleutel-api "${API_FILES[@]}"
try_settings sleutel_runner sleutel-runner "$ETC/runner.env"
# The runner works as an ordinary user that is in the group of the Docker socket. Check that before the old one goes.
DGID=$(stat -c %g "$SOCK")
docker run --rm --user 1000:1000 --group-add "$DGID" --cap-drop ALL -v "$SOCK":/var/run/docker.sock sleutel-runner \
  node -e 'require("http").get({ socketPath: "/var/run/docker.sock", path: "/_ping" }, r => process.exit(r.statusCode === 200 ? 0 : 1)).on("error", () => process.exit(1))' \
  || { echo "The runner (user 1000, group $DGID) cannot use /var/run/docker.sock: the socket must be writable for its group. Nothing was changed."; exit 1; }

# The data: every chat, project and setting. The copy is made with the image that was just built, so that nothing has
# to be fetched for it, and the update does not go on without it. It is written under another name and gets its own
# only once it can be read back, so that a run that is stopped while it copies leaves no archive that looks whole.
# The API goes on running meanwhile, and a file it replaces or removes while tar reads the folder makes tar fail: a
# copy that fails is made again, three tries in all.
copy_data() {
  local try why="" free
  PART=$BACKUP/sleutel_data.tgz.part
  for try in 1 2 3; do
    [ -z "$why" ] || echo "   the copy of the data did not work ($why); it is made again"
    if why=$(docker run --rm --user 0 --network none --entrypoint tar -v sleutel_data:/data:ro sleutel-api czf - --exclude='./users/*/files/*/*.up' -C /data . 2>&1 >"$PART"); then
      if whole_copy "$PART"; then
        mv "$PART" "$BACKUP/sleutel_data.tgz" || { why="it could not be given its name"; break; }
        PART=""; return 0
      fi
      why="what came out cannot be read back"
    else
      why=$(grep -m 1 . <<<"$why" || echo "tar stopped with a failure")      # the first line says what went wrong
    fi
  done
  rm -f "$PART"; PART=""
  echo "The data (volume sleutel_data) could not be copied to $BACKUP, so the update stops here. Nothing was changed: what ran"
  echo "before this run still runs. It was tried three times; the last time: $why."
  free=$(df -Pm "$BACKUPS" 2>/dev/null | awk 'NR==2 {print $4}' || true)
  echo "${free:+$free MB are free on that disk. }Older backups are in $BACKUPS."
  return 1
}
if docker volume inspect sleutel_data >/dev/null 2>&1; then
  copy_data || exit 1
  echo "backup:     $BACKUP (page, vhost, settings and data)"
else
  echo "backup:     $BACKUP (page, vhost and settings; there is no data yet)"
fi
prune_backups

echo "== sandbox network and firewall"
docker network inspect $SBXNET >/dev/null 2>&1 || docker network create --driver bridge --subnet $SBXSUB \
  -o com.docker.network.bridge.enable_icc=false -o com.docker.network.bridge.name=br-sleutelsbx $SBXNET >/dev/null
SBXSUB=$(docker network inspect $SBXNET --format '{{(index .IPAM.Config 0).Subnet}}')
docker network inspect sleutel_internal >/dev/null 2>&1 || docker network create --internal sleutel_internal >/dev/null
# Firewall: what is on the sandbox network (sandboxes with open internet, and the egress proxy) may reach the
# public internet, but not this VPS, other containers or private networks.
cat > "$FW" <<FW
#!/bin/sh
set -e
S=$SBXSUB
for d in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16; do
  iptables -C DOCKER-USER -s \$S -d \$d -j DROP 2>/dev/null || iptables -I DOCKER-USER -s \$S -d \$d -j DROP
done
iptables -C INPUT -s \$S -j DROP 2>/dev/null || iptables -I INPUT -s \$S -j DROP
FW
chmod 755 "$FW"
cat > "$ROOT/etc/systemd/system/sleutel-sandbox-fw.service" <<UNIT
[Unit]
Description=Firewall rules for the Sleutel sandbox network
After=docker.service
Requires=docker.service
[Service]
Type=oneshot
ExecStart=$FW
RemainAfterExit=yes
[Install]
WantedBy=multi-user.target
UNIT
{ systemctl daemon-reload && systemctl enable sleutel-sandbox-fw.service; } >/dev/null 2>&1 \
  || echo "!! Could not enable sleutel-sandbox-fw.service: after a reboot the firewall rules must be put back by hand ($FW)."
"$FW" \
  || { echo "The firewall rules for the sandbox network could not be set (is iptables there?). The running containers were not touched."; exit 1; }

install -d -m 755 -o 1000 -g 1000 "$EGRESS"
chown -R 1000:1000 "$EGRESS"
docker volume create sleutel_probe >/dev/null      # lets the runner see how full the disk with Docker's volumes is
docker volume create sleutel_data >/dev/null
# The nightly copies of the data, which the API makes itself (BACKUP_DIR=/backups below; BACKUP_KEEP=0 in api.env turns
# them off). A volume of their own, so that no copy is ever inside the data it copies; it is on the same disk, so the
# README says to copy it elsewhere now and then. The update's own copy of the data (copy_data) is of sleutel_data alone.
docker volume create sleutel_backups >/dev/null
# What each person may spend on the site's key of Claude a month (README: Claude included): a file of the owner's in a
# folder that the API reads read-only at /owner, a folder because an editor that saves by renaming would leave a file
# mounted alone at its old version. The example is written only when there is no file at all. Every run gives the file
# root, group 1000 (the API's user) and 640 again, so that a save that left it readable for root alone is undone; its
# text is never touched, and a link is left as it is (chown and chmod would change what it leads to).
install -d -m 750 -o 0 -g 1000 "$ETC/owner"
LIMITS=$ETC/owner/limits
if [ ! -e "$LIMITS" ] && [ ! -L "$LIMITS" ]; then
  EXAMPLE=$(mktemp)
  cat > "$EXAMPLE" <<'EXAMPLE_END'
# What each person may spend on Claude on this site a month, with the key of the site, in dollars.
# One line per address: "address = dollars", or "address = none" for no limit. Everyone without a line has
# SITE_ANTHROPIC_LIMIT (in /etc/sleutel/api.env; not set or empty: no limit). Sleutel reads this file again within
# five seconds of a save; it must stay readable for group 1000 (each run of install.sh sees to that). A line it cannot
# read gives its address the limit 0 until it is put right. Lines that start with # are comments. For example:
#
# owner@example.test = none
# friend@example.test = 5
EXAMPLE_END
  install -m 640 -o 0 -g 1000 "$EXAMPLE" "$LIMITS"
  rm -f "$EXAMPLE"
elif [ -L "$LIMITS" ]; then
  echo "limits:     $LIMITS is a link: it is left as it is (Sleutel must be able to read what it leads to, as group 1000)"
elif [ -f "$LIMITS" ]; then
  { chown 0:1000 "$LIMITS" && chmod 640 "$LIMITS"; } || echo "!! $LIMITS could not be given group 1000 and mode 640: Sleutel may not be able to read it"
fi
TOKFILE=$ROOT/root/.sleutel-runner-token
[ -s "$TOKFILE" ] || (umask 077; head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' > "$TOKFILE")
RUNNER_TOKEN=$(cat "$TOKFILE"); export RUNNER_TOKEN

# ------------------------------------------------------------------------------- everything: the containers are replaced

echo "== egress proxy, runner and API: the new ones are started, and the ones from before go when the new ones answer"
set_aside
# The proxy has no Docker socket and no way to the runner or the API: only its folder and the internet.
STARTED+=(sleutel_egress)
docker run -d --name sleutel_egress --restart unless-stopped --network $SBXNET \
  --user 1000:1000 --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 192m \
  -v "$EGRESS":/egress \
  --health-cmd 'test $(( $(date +%s) - $(stat -c %Y /egress/.alive) )) -lt 20' --health-interval 30s --health-timeout 3s \
  sleutel-runner node egress.js >/dev/null
STARTED+=(sleutel_runner)
docker run -d --name sleutel_runner --restart unless-stopped --network sleutel_internal \
  --user 1000:1000 --group-add "$DGID" --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 256m \
  -v "$SOCK":/var/run/docker.sock -v "$EGRESS":/egress -v sleutel_probe:/probe:ro \
  --env-file "$ETC/runner.env" \
  -e RUNNER_TOKEN -e SANDBOX_IMAGE=sleutel-sandbox -e SANDBOX_NETWORK=$SBXNET -e EGRESS_HOST_DIR="$EGRESS" \
  sleutel-runner >/dev/null
STARTED+=(sleutel_api)
docker run -d --name sleutel_api --restart unless-stopped --network "$NET" \
  --cap-drop ALL --security-opt no-new-privileges \
  -v sleutel_data:/data -v sleutel_backups:/backups -v "$ETC/owner":/owner:ro \
  "${API_FILES[@]/#/--env-file=}" -e RUNNER_URL=http://sleutel_runner:8790 -e RUNNER_TOKEN -e SITE_ANTHROPIC_LIMITS_FILE=/owner/limits -e BACKUP_DIR=/backups \
  --memory 512m -e NODE_OPTIONS=--max-old-space-size=384 sleutel-api >/dev/null
docker network connect sleutel_internal sleutel_api

if ! accept 15 30; then
  echo "!! The new $BROKEN does not work: $WHY. The last lines it wrote:"
  docker logs --tail 15 "$BROKEN" 2>&1 | sed 's/^/   | /' || true
  echo "The update of the containers is undone:"
  put_back
  echo "The page and the vhost were not touched. Solve what the lines above say and run this script again."
  exit 1
fi
let_go || echo "   The next run of this script removes it first."      # the new ones work: this run goes on
# Sandboxes of a runner from before the environments: the new one would not find them again.
for c in $(docker ps -aq --filter label=sleutel.sandbox=1); do
  [ -n "$(docker inspect "$c" --format '{{index .Config.Labels "sleutel.spec"}}' 2>/dev/null)" ] || docker rm -f "$c" >/dev/null 2>&1 || true
done
docker logs --tail 5 sleutel_api

# ------------------------------------------------------------------------------------ everything: nginx and the page

echo "== nginx: page + /api/ route"
WROTE=0
if [ -f "$CONF/sleutel.conf" ] && [ $WRITE_VHOST = 0 ]; then
  echo "vhost: $CONF/sleutel.conf is kept as it is (--nginx writes it again)"
  vhost_notes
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
install_page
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
  # Sleutel works, but nginx, and every site on it, would not start again: the run must not end with "Done.".
  bad "nginx: its configuration does not pass nginx -t, so nginx would not start again (see above)"
else
  cp -a "$CONF/sleutel.conf" "$BACKUP/sleutel.conf.refused"
  if [ -f "$BACKUP/sleutel.conf" ]; then
    cp -a "$BACKUP/sleutel.conf" "$CONF/sleutel.conf"
    echo "!! nginx does not accept its configuration with the new vhost in it (see above). The vhost from before this"
    echo "   run was put back; the new one is in $BACKUP/sleutel.conf.refused"
    bad "nginx: the vhost of this run was refused, so the vhost from before is still in use"
  else
    rm -f "$CONF/sleutel.conf"
    record_installed || true      # the containers and the page of this run are in place
    echo "nginx does not accept its configuration with the vhost in it (see above), so the vhost was taken away again;"
    echo "a copy is in $BACKUP/sleutel.conf.refused"
    echo "The containers run and the page is in place, but nginx does not serve it yet. Run this script again when what"
    echo "nginx names is solved."
    exit 1
  fi
fi

# ------------------------------------------------------------------------------- everything: the automatic updates

# A setting of update.env, read the way sleutel-update reads it: the last line with a value counts, and spaces and
# quotes around the value go. Nothing when it is not there.
upd_get() {
  local line v got=""
  [ -f "$ETC/update.env" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%$'\r'}
    [[ $line =~ ^[[:space:]]*$1[[:space:]]*=[[:space:]]*(.*)$ ]] || continue
    v=${BASH_REMATCH[1]}; v=${v%"${v##*[![:space:]]}"}
    if [[ $v =~ ^\"(.*)\"$ ]] || [[ $v =~ ^\'(.*)\'$ ]]; then v=${BASH_REMATCH[1]}; fi
    [ -z "$v" ] || got=$v
  done < "$ETC/update.env"
  printf '%s' "$got"
}

# The settings of sleutel-update. Made the first time, with the defaults; after that what is in the file stays, apart
# from WHEN (with --auto-update), INSTALL_ARGS and HTML, which follow this run (a setting that is in it twice is
# then in it once). Root's alone: it decides what runs as root.
write_update_env() {
  local tmp args=""
  [ $DEV = 1 ] || args=--no-dev
  tmp=$(mktemp "$ETC/.update.env.XXXXXX") || return 1
  if [ -f "$ETC/update.env" ]; then
    W=$AUTO A=$args H=$HTML awk '
      function put(n, v) { if (!(n in done)) print n "=" v; done[n] = 1 }
      /^[ \t]*WHEN[ \t]*=/ && ENVIRON["W"] != "" { put("WHEN", ENVIRON["W"]); next }
      /^[ \t]*INSTALL_ARGS[ \t]*=/ { put("INSTALL_ARGS", ENVIRON["A"]); next }
      /^[ \t]*HTML[ \t]*=/ { put("HTML", ENVIRON["H"]); next }
      { print }
      END { if (ENVIRON["W"] != "" && !("WHEN" in done)) print "WHEN=" ENVIRON["W"]
            if (!("INSTALL_ARGS" in done)) print "INSTALL_ARGS=" ENVIRON["A"]
            if (!("HTML" in done)) print "HTML=" ENVIRON["H"] }' "$ETC/update.env" > "$tmp" || { rm -f "$tmp"; return 1; }
  else
    printf '%s\n' \
      "# Settings of sleutel-update, the automatic updates of Sleutel from GitHub (README: \"Updates from GitHub\";" \
      "# sleutel-update --help). One NAME=value per line; only root may change this file. install.sh sets INSTALL_ARGS" \
      "# and HTML on every run, and WHEN when it is given --auto-update; the rest stays as it is here." \
      "REMOTE=https://github.com/IvenGe/sleutel.git" \
      "BRANCH=main" \
      "# hourly, daily (at about 04:00) or off" \
      "WHEN=${AUTO:-hourly}" \
      "# the options of a full install: --no-dev, or none" \
      "INSTALL_ARGS=$args" \
      "# 1: only a commit with a signature that git verify-commit accepts with the keys of root is installed" \
      "VERIFY=0" \
      "# the folder nginx serves: the state of the updates goes to sleutel/update.json in it, for the page" \
      "HTML=$HTML" > "$tmp" || { rm -f "$tmp"; return 1; }
  fi
  { chmod 600 "$tmp" && mv -f "$tmp" "$ETC/update.env"; } || { rm -f "$tmp"; return 1; }
}

# sleutel-update, its settings and its timer. Something here that does not work is said, but is no failed check:
# Sleutel itself works, it only does not update by itself.
set_up_updater() {
  local tmp="" why="" when branch remote units=$ROOT/etc/systemd/system by_hand="To update: sleutel-update, or git pull and bash install.sh."
  write_update_env || { echo "!! auto-update: $ETC/update.env could not be written, so the automatic updates were not set up. $by_hand"; return 0; }
  # Replaced in one step, not changed in place: a sleutel-update that runs this script goes on reading the file it
  # was started from. One that bash cannot read is not put in place: it would never run again, and nothing but a run
  # of this script by hand would replace it. The one from before then stays, and the timer goes on running it.
  tmp=$(mktemp "${UPDATER%/*}/.sleutel-update.XXXXXX" 2>/dev/null) || tmp=""
  if [ -z "$tmp" ] || ! cp "$HERE/update.sh" "$tmp"; then why="it could not be written"
  elif ! bash -n "$tmp" 2>/dev/null; then why="bash cannot read the update.sh of this version"
  elif ! { chmod 755 "$tmp" && mv -f "$tmp" "$UPDATER"; }; then why="it could not be written"
  fi
  if [ -n "$why" ]; then
    [ -z "$tmp" ] || rm -f "$tmp"
    [ -f "$UPDATER" ] || { echo "!! auto-update: $UPDATER was not put in place ($why), so the automatic updates were not set up. $by_hand"; return 0; }
    echo "!! auto-update: $UPDATER was not replaced ($why); the one from before stays and goes on updating this server."
  fi
  when=$(upd_get WHEN); when=${when:-hourly}
  case "$when" in hourly|daily|off) ;; *)
    echo "!! auto-update: WHEN=$when in $ETC/update.env is not hourly, daily or off, so sleutel-update does nothing; the timer was left as it was. bash install.sh --auto-update=hourly sets it."
    return 0 ;;
  esac
  branch=$(upd_get BRANCH); branch=${branch:-main}
  remote=$(upd_get REMOTE); remote=${remote:-https://github.com/IvenGe/sleutel.git}
  remote=$(sed -E 's#([A-Za-z][A-Za-z0-9+.-]*://)[^/@[:space:]]*@#\1#g; s#\.git$##' <<<"$remote")      # without a name and password
  { printf '%s\n' "[Unit]" \
      "Description=Sleutel: install the newest version from GitHub when there is one (sleutel-update)" \
      "Wants=network-online.target" \
      "After=network-online.target docker.service" \
      "[Service]" \
      "Type=oneshot" \
      "ExecStart=$UPDATER" \
      "TimeoutStartSec=3600" \
      "Environment=HOME=/root" > "$units/sleutel-update.service" &&
    printf '%s\n' "[Unit]" \
      "Description=Sleutel: look for a newer version on GitHub (WHEN in /etc/sleutel/update.env)" \
      "[Timer]" \
      "OnCalendar=$([ "$when" = daily ] && echo '*-*-* 04:00' || echo hourly)" \
      "RandomizedDelaySec=900" \
      "Persistent=true" \
      "[Install]" \
      "WantedBy=timers.target" > "$units/sleutel-update.timer"; } \
    || { echo "!! auto-update: the units of sleutel-update could not be written in $units, so this server does not update by itself. $by_hand"; return 0; }
  if ! command -v systemctl >/dev/null; then
    echo "!! auto-update: this server has no systemctl, so it does not update by itself. $by_hand"
  elif [ "$when" = off ]; then
    if { systemctl daemon-reload && systemctl disable --now sleutel-update.timer; } >/dev/null 2>&1; then echo "auto-update: off; bash install.sh --auto-update=hourly turns it on"
    else echo "!! auto-update: systemctl could not turn sleutel-update.timer off; when it runs, sleutel-update does nothing (WHEN=off in $ETC/update.env)."; fi
  elif { systemctl daemon-reload && systemctl enable --now sleutel-update.timer; } >/dev/null 2>&1; then
    echo "auto-update: $([ "$when" = daily ] && echo 'every day at about 04:00' || echo 'every hour') from $remote ($branch); bash install.sh --auto-update=off turns it off"
  else
    echo "!! auto-update: systemctl could not set up sleutel-update.timer, so this server does not update by itself. $by_hand"
  fi
}
set_up_updater || true

echo "== checks"
check_page
check_api
check_sandbox
finish "Open https://$SITE, sign in, and check Settings > Account and Settings > Automation."
