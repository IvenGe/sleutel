'use strict';
// The kinds of network a sandbox can have (lib/nets.js): a table whose entries all answer the same questions.
const test = require('node:test');
const assert = require('node:assert/strict');
const createNets = require('../../lib/nets');
const { REGISTRIES } = require('../../lib/hosts');
const { fakeEgress, aSpec } = require('./fakes');

const NAME = 'sbx-0123456789abcdef0123';
function table({ ALLOW_OPEN = true, ...proxy } = {}) {
  const egress = fakeEgress(proxy);
  return { egress, nets: createNets({ ALLOW_OPEN, NET: 'sleutel_sandbox', egress }) };
}
const refused = (fn, code, text) => assert.throws(fn, e => { assert.equal(e.code, code); assert.equal(e.message, text); return true; });

test('the table has none, limited and open, and every entry has the same members', () => {
  const { nets } = table();
  assert.deepEqual([...nets.keys()], ['none', 'limited', 'open']);
  const members = entry => Object.keys(entry).sort().map(k => `${k}: ${Array.isArray(entry[k]) ? 'list' : typeof entry[k]}`);
  for (const [kind, entry] of nets) assert.deepEqual(members(entry), members(nets.get('none')), kind);
  assert.deepEqual(Object.keys(nets.get('none')).sort(), ['binds', 'cmd', 'door', 'doorError', 'env', 'hosts', 'network', 'refusal', 'refused', 'use']);
});

test('no network can always be given, open only when the server allows it, limited only while the egress proxy runs', () => {
  for (const [kind] of table().nets) assert.equal(table().nets.get(kind).refusal(), '', kind);
  assert.equal(table({ ALLOW_OPEN: false }).nets.get('open').refusal(), 'Open internet access for sandboxes is turned off on this server.');
  assert.equal(table({ installed: false }).nets.get('limited').refusal(), 'Limited network access is not installed on this server. Run install.sh again.');
  assert.equal(table({ running: false }).nets.get('limited').refusal(), 'Limited network access is not available right now: the network proxy on the server is not running.');
  assert.equal(table({ ALLOW_OPEN: false, installed: false }).nets.get('none').refusal(), '');
});

test('the proxy is asked each time, so the answer follows it when it stops and starts', () => {
  const { nets, egress } = table();
  assert.equal(nets.get('limited').refusal(), '');
  egress.running = false; assert.match(nets.get('limited').refusal(), /not running/);
  egress.running = true; assert.equal(nets.get('limited').refusal(), '');
});

test('only the limited network has a list of hosts', () => {
  const { nets } = table(), asked = { hosts: ['GitHub.com', 'github.com', '*.example.org', 'https://api.example.com/v1', 'odd.example.net:8443'], registries: true };
  assert.deepEqual(nets.get('none').hosts(asked), []);
  assert.deepEqual(nets.get('open').hosts(asked), []);
  // Written the way the proxy reads them, each host once, the package registries first when they are asked for.
  assert.deepEqual(nets.get('limited').hosts({ ...asked, registries: false }), ['github.com', '*.example.org', 'api.example.com', 'odd.example.net:8443']);
  assert.deepEqual(nets.get('limited').hosts(asked), [...REGISTRIES, '*.example.org', 'api.example.com', 'odd.example.net:8443']);
  assert.deepEqual(nets.get('limited').hosts({}), []);
  assert.deepEqual(nets.get('limited').hosts({ hosts: 'example.com' }), [], 'a list that is not a list is no list');
});

test('a host the list cannot use is refused, by name', () => {
  const { nets } = table();
  refused(() => nets.get('limited').hosts({ hosts: ['example.com', '10.0.0.1'] }), 400, '"10.0.0.1" is not a host name the network list can use. Write it like example.com or *.example.com.');
  refused(() => nets.get('limited').hosts({ hosts: ['x'.repeat(200)] }), 400, `"${'x'.repeat(80)}" is not a host name the network list can use. Write it like example.com or *.example.com.`);
  for (const bad of ['localhost', '*', '*.com', '', null, 42]) assert.throws(() => nets.get('limited').hosts({ hosts: [bad] }), { code: 400 }, String(bad));
});

test('what the commands of the user are told about the network', () => {
  const { nets } = table();
  assert.deepEqual(nets.get('none').env, []);
  assert.deepEqual(nets.get('open').env, []);
  assert.deepEqual(nets.get('limited').env, ['HTTP_PROXY=http://127.0.0.1:3128', 'HTTPS_PROXY=http://127.0.0.1:3128', 'http_proxy=http://127.0.0.1:3128', 'https_proxy=http://127.0.0.1:3128',
    'NO_PROXY=localhost,127.0.0.1,::1', 'no_proxy=localhost,127.0.0.1,::1', 'NODE_USE_ENV_PROXY=1']);
});

test('before a sandbox with the limited network is made or used, its list of hosts is written for the proxy', () => {
  const { nets, egress } = table(), spec = aSpec({ net: 'limited', hosts: ['example.com'] });
  nets.get('none').use(NAME, spec); nets.get('open').use(NAME, spec);
  assert.deepEqual(egress.policies, [], 'the other kinds write nothing');
  nets.get('limited').use(NAME, spec);
  assert.deepEqual(egress.policies, [{ name: NAME, hosts: ['example.com'] }]);
});

test('preparing a sandbox with the limited network waits at the door for the proxy, and says why it gave up', () => {
  const { nets } = table(), limited = nets.get('limited');
  assert.equal(nets.get('none').door, ''); assert.equal(nets.get('open').door, '');
  assert.equal(limited.door, ' && { command -v socat >/dev/null || exit 3; } && { n=0; until [ -S /run/egress/proxy.sock ]; do n=$((n+1)); [ $n -gt 80 ] && exit 4; sleep 0.1; done; }');
  assert.deepEqual([limited.doorError(3).code, limited.doorError(3).message], [409, 'The image of this environment cannot use the limited network (it has no socat). Rebuild the sandbox images with install.sh.']);
  assert.deepEqual([limited.doorError(4).code, limited.doorError(4).message], [503, 'The network proxy on the server did not open up for this sandbox. Try again; if it keeps happening, look at the sleutel_egress container.']);
  assert.equal(limited.doorError(1), null, 'any other exit code is not about the network');
});

test('what the proxy refused is only known for the limited network', () => {
  const { nets, egress } = table();
  egress.refused.push({ name: NAME, at: 1000, host: 'old.example.com' }, { name: NAME, at: 5000, host: 'evil.example.com' }, { name: 'sbx-ffffffffffffffffffff', at: 6000, host: 'other.example.com' });
  assert.deepEqual(nets.get('limited').refused(NAME, 2000), ['evil.example.com']);
  assert.deepEqual(nets.get('none').refused(NAME, 0), []);
  assert.deepEqual(nets.get('open').refused(NAME, 0), []);
});
