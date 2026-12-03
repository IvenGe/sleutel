'use strict';
// The kinds of extra packages an environment can list (apt, pip, npm): for each kind, what counts as the name of a
// package and how its packages are installed. A new kind is a new entry in PACKAGES.
// Only names that pass the check of their kind ever reach the script below, which runs as root (see software.js).
// Nothing here talks to Docker or keeps anything.

const RECIPE = 1;                                // goes up when the script changes, so that images are made again
const MAX_PKGS = 40;                             // packages of one kind in one environment

// kind: the name of the list in an environment. name: what one package may be called (with a version if you like).
// example: shown when a name is refused. variable: holds the names, one per line, while the script runs.
// install: the piece of the script that installs them.
const PACKAGES = [
  { kind: 'apt', name: /^[a-z0-9][a-z0-9+.-]{1,62}$/, example: 'ffmpeg', variable: 'APT_PKGS', install: `if [ -n "$APT_PKGS" ]; then
  echo "== System packages: $(show "$APT_PKGS")"
  apt-get update -q
  printf '%s\\n' "$APT_PKGS" | xargs -d '\\n' apt-get install -y -q --no-install-recommends
  rm -rf /var/lib/apt/lists/*
fi
` },
  { kind: 'pip', name: /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?(?:\[[A-Za-z0-9._-]+(?:,[A-Za-z0-9._-]+)*\])?(?:(?:==|>=|<=|~=|!=|<|>)[A-Za-z0-9][A-Za-z0-9.*+!_-]{0,30}(?:,(?:==|>=|<=|~=|!=|<|>)[A-Za-z0-9][A-Za-z0-9.*+!_-]{0,30})*)?$/,
    example: 'requests or requests==2.32.3', variable: 'PIP_PKGS', install: `if [ -n "$PIP_PKGS" ]; then
  echo "== Python packages: $(show "$PIP_PKGS")"
  printf '%s\\n' "$PIP_PKGS" | xargs -d '\\n' pip install --no-input
fi
` },
  { kind: 'npm', name: /^(?:@[a-z0-9][a-z0-9._~-]{0,62}\/)?[a-z0-9][a-z0-9._~-]{0,62}(?:@[A-Za-z0-9^~][A-Za-z0-9.^~*+-]{0,30})?$/,
    example: 'typescript or typescript@5.6', variable: 'NPM_PKGS', install: `if [ -n "$NPM_PKGS" ]; then
  echo "== npm packages: $(show "$NPM_PKGS")"
  printf '%s\\n' "$NPM_PKGS" | xargs -d '\\n' npm install -g --prefix /usr/local
fi
` },
];

// The script that installs the packages of all kinds, one kind after the other.
const BUILD_SH = `set -e
export DEBIAN_FRONTEND=noninteractive PIP_ROOT_USER_ACTION=ignore PIP_PROGRESS_BAR=off PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
export NPM_CONFIG_PROGRESS=false NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false NPM_CONFIG_AUDIT=false NO_COLOR=1
show() { printf '%s' "$1" | tr '\\n' ' '; }
${PACKAGES.map(k => k.install).join('')}rm -rf /root/.cache /root/.npm /tmp/* /var/tmp/* 2>/dev/null || true
# Nothing in a sandbox may raise its rights: no file keeps a setuid or setgid bit.
find / -xdev -type f -perm /6000 -exec chmod a-s {} +
echo "== The software is installed"
`;
// The variables that hand the script its lists. lists: { apt: [names], pip: [names], npm: [names] }.
const buildEnv = lists => PACKAGES.map(k => `${k.variable}=${lists[k.kind].join('\n')}`);

module.exports = { RECIPE, MAX_PKGS, PACKAGES, BUILD_SH, buildEnv };
