'use strict';
// The kinds of extra packages an environment can ask for (lib/packages.js): which names each kind takes, and the
// script that installs them as root in a container of its own. The names are the only thing of a request that
// ends up in that script, so what a name may look like is what keeps a request from running something else.
const test = require('node:test');
const assert = require('node:assert/strict');
const { RECIPE, MAX_PKGS, PACKAGES, BUILD_SH, buildEnv } = require('../../lib/packages');

// The script as the runner has always written it into the container that installs the software.
const SCRIPT = `set -e
export DEBIAN_FRONTEND=noninteractive PIP_ROOT_USER_ACTION=ignore PIP_PROGRESS_BAR=off PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
export NPM_CONFIG_PROGRESS=false NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false NPM_CONFIG_AUDIT=false NO_COLOR=1
show() { printf '%s' "$1" | tr '\\n' ' '; }
if [ -n "$APT_PKGS" ]; then
  echo "== System packages: $(show "$APT_PKGS")"
  apt-get update -q
  printf '%s\\n' "$APT_PKGS" | xargs -d '\\n' apt-get install -y -q --no-install-recommends
  rm -rf /var/lib/apt/lists/*
fi
if [ -n "$PIP_PKGS" ]; then
  echo "== Python packages: $(show "$PIP_PKGS")"
  printf '%s\\n' "$PIP_PKGS" | xargs -d '\\n' pip install --no-input
fi
if [ -n "$NPM_PKGS" ]; then
  echo "== npm packages: $(show "$NPM_PKGS")"
  printf '%s\\n' "$NPM_PKGS" | xargs -d '\\n' npm install -g --prefix /usr/local
fi
rm -rf /root/.cache /root/.npm /tmp/* /var/tmp/* 2>/dev/null || true
# Nothing in a sandbox may raise its rights: no file keeps a setuid or setgid bit.
find / -xdev -type f -perm /6000 -exec chmod a-s {} +
echo "== The software is installed"
`;
// What a name must look like, per kind, as it has always been.
const NAME = {
  apt: /^[a-z0-9][a-z0-9+.-]{1,62}$/,
  pip: /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?(?:\[[A-Za-z0-9._-]+(?:,[A-Za-z0-9._-]+)*\])?(?:(?:==|>=|<=|~=|!=|<|>)[A-Za-z0-9][A-Za-z0-9.*+!_-]{0,30}(?:,(?:==|>=|<=|~=|!=|<|>)[A-Za-z0-9][A-Za-z0-9.*+!_-]{0,30})*)?$/,
  npm: /^(?:@[a-z0-9][a-z0-9._~-]{0,62}\/)?[a-z0-9][a-z0-9._~-]{0,62}(?:@[A-Za-z0-9^~][A-Za-z0-9.^~*+-]{0,30})?$/,
};
const kind = k => PACKAGES.find(p => p.kind === k);

test('the kinds of packages, in the order they are installed, and how many of one kind an environment may have', () => {
  assert.deepEqual(PACKAGES.map(p => [p.kind, p.variable, p.example]), [['apt', 'APT_PKGS', 'ffmpeg'], ['pip', 'PIP_PKGS', 'requests or requests==2.32.3'], ['npm', 'NPM_PKGS', 'typescript or typescript@5.6']]);
  assert.deepEqual([MAX_PKGS, RECIPE], [40, 1]);
});

test('the script that installs the software is the one the runner has always used', () => {
  assert.equal(BUILD_SH, SCRIPT);
});

test('what a name must look like has not changed for any kind', () => {
  for (const p of PACKAGES) assert.deepEqual([p.name.source, p.name.flags], [NAME[p.kind].source, NAME[p.kind].flags], p.kind);
});

test('names of packages, with a version where the kind has one', () => {
  for (const name of ['ffmpeg', 'libssl-dev', 'g++', 'python3.12', 'lib32z1']) assert.ok(kind('apt').name.test(name), name);
  for (const name of ['requests', 'requests==2.32.3', 'pandas>=2,<3', 'uvicorn[standard]', 'scikit-learn~=1.5', 'A', 'zope.interface!=5.0']) assert.ok(kind('pip').name.test(name), name);
  for (const name of ['typescript', 'typescript@5.6', '@angular/cli', '@types/node@^22', 'left-pad@~1.3.0']) assert.ok(kind('npm').name.test(name), name);
});

test('nothing that is more than a name gets through: no options, no addresses, no files, nothing a shell would read', () => {
  const never = ['', ' ', 'a b', '-y', '--force-yes', 'pkg;rm -rf /', 'pkg\nother', '$(id)', '`id`', 'a|b', 'a&&b', '../x', '/etc/passwd', 'x'.repeat(200), 'pkg\0'];
  for (const p of PACKAGES) for (const name of never) assert.equal(p.name.test(name), false, `${p.kind}: ${JSON.stringify(name)}`);
  for (const name of ['Ffmpeg', 'pkg=1.0', 'pkg/stable', 'a', 'pkg:amd64', 'pkg_name']) assert.equal(kind('apt').name.test(name), false, name);
  for (const name of ['git+https://github.com/x/y', 'https://example.com/x.whl', './local', '-r requirements.txt', 'pkg @ file:///x', 'pkg==', 'pkg[', 'pkg; python_version<"3"', '-e .', '_x', 'x_']) assert.equal(kind('pip').name.test(name), false, name);
  for (const name of ['github:user/repo', 'user/repo', 'https://example.com/x.tgz', 'file:../x', 'Typescript', '@scope/', 'pkg@', 'pkg@latest/x', 'npm:other@1', '.hidden', '_x']) assert.equal(kind('npm').name.test(name), false, name);
});

test('the lists reach the script as variables, one name on a line, in the order of the kinds', () => {
  assert.deepEqual(buildEnv({ npm: ['typescript@5.6'], apt: ['ffmpeg', 'jq'], pip: [] }), ['APT_PKGS=ffmpeg\njq', 'PIP_PKGS=', 'NPM_PKGS=typescript@5.6']);
});

test('the script installs each kind only when it has names, and ends by taking away every way to raise rights', () => {
  const at = text => { const i = BUILD_SH.indexOf(text); assert.ok(i >= 0, text); return i; };
  const order = ['set -e', 'if [ -n "$APT_PKGS" ]; then', 'apt-get install -y -q --no-install-recommends', 'if [ -n "$PIP_PKGS" ]; then', 'pip install --no-input',
    'if [ -n "$NPM_PKGS" ]; then', 'npm install -g --prefix /usr/local', 'find / -xdev -type f -perm /6000 -exec chmod a-s {} +', 'echo "== The software is installed"'].map(at);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  // Every name is handed to the installer as a word of its own: the script never lets a shell read a name.
  assert.equal((BUILD_SH.match(/xargs -d '\\n'/g) || []).length, 3);
});
