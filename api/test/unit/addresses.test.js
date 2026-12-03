'use strict';
// Which addresses a page may be read from (lib/addresses.js): the check of one address, and the lookup of a
// name that refuses private answers, with a made-up name service.
const test = require('node:test');
const assert = require('node:assert/strict');
const { privateIp, createSafeLookup } = require('../../lib/addresses');

test('addresses of this machine and of private networks are private', () => {
  for (const ip of ['127.0.0.1', '127.255.255.254', '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '0.0.0.0', '0.1.2.3',
    '100.64.0.1', '100.127.255.255', '192.0.0.1', '192.0.2.1', '192.88.99.1', '198.18.0.1', '198.19.255.255', '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255'])
    assert.equal(privateIp(ip), true, ip);
});

test('addresses on the public internet are not', () => {
  for (const ip of ['1.1.1.1', '8.8.8.8', '93.184.216.34', '100.63.255.255', '100.128.0.1', '172.15.255.255', '172.32.0.1', '192.167.255.255', '192.169.0.1', '169.253.0.1', '198.17.255.255', '198.20.0.1',
    '192.88.98.1', '11.0.0.1', '126.255.255.255', '128.0.0.1', '223.255.255.255'])
    assert.equal(privateIp(ip), false, ip);
});

test('what is not a whole IPv4 address counts as private', () => {
  for (const ip of ['', 'example.com', '1.2.3', '1.2.3.4.5', '256.1.1.1', '1.2.3.x', '-1.2.3.4']) assert.equal(privateIp(ip), true, JSON.stringify(ip));
});

test('IPv6: this machine, local networks and special ranges are private, the rest is not', () => {
  for (const ip of ['::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'fe90::1', 'fea0::1', 'febf::1', 'ff02::1', '64:ff9b::1.2.3.4', '2001:db8::1', '2001:DB8::1', '100::1', 'FE80::1'])
    assert.equal(privateIp(ip), true, ip);
  for (const ip of ['2606:4700:4700::1111', '2a00:1450:4007:80c::200e', '2001:4860:4860::8888', 'fec0::1']) assert.equal(privateIp(ip), false, ip);
});

test('an IPv4 address written as IPv6 is judged as the IPv4 address', () => {
  assert.equal(privateIp('::ffff:127.0.0.1'), true);
  assert.equal(privateIp('::ffff:10.1.2.3'), true);
  assert.equal(privateIp('::FFFF:192.168.0.1'), true);
  assert.equal(privateIp('::ffff:8.8.8.8'), false);
});

// A name service that answers from a list; it has the one function of node's dns module that is used.
const fakeDns = answers => {
  const asked = [];
  return { asked, lookup(host, opts, cb) { asked.push({ host, opts }); const a = answers[host]; setImmediate(() => (a instanceof Error ? cb(a) : cb(null, a))); } };
};
const look = (lookup, host, opts) => new Promise(resolve => lookup(host, opts, (err, address, family) => resolve({ err, address, family })));

test('a name with only public addresses gives its first address', async () => {
  const dns = fakeDns({ 'example.com': [{ address: '93.184.216.34', family: 4 }, { address: '2606:4700:4700::1111', family: 6 }] });
  const r = await look(createSafeLookup(dns), 'example.com', {});
  assert.equal(r.err, null); assert.equal(r.address, '93.184.216.34'); assert.equal(r.family, 4);
  assert.deepEqual(dns.asked, [{ host: 'example.com', opts: { all: true } }]);      // always asks for every address, whatever the caller asked
});

test('asked for all addresses, it gives all of them', async () => {
  const list = [{ address: '93.184.216.34', family: 4 }, { address: '1.1.1.1', family: 4 }];
  const r = await look(createSafeLookup(fakeDns({ 'example.com': list })), 'example.com', { all: true });
  assert.equal(r.err, null); assert.deepEqual(r.address, list);
});

test('a name with a private address is refused, also when its other addresses are public', async () => {
  const dns = fakeDns({ 'inside.example': [{ address: '10.0.0.5', family: 4 }], 'mixed.example': [{ address: '93.184.216.34', family: 4 }, { address: '127.0.0.1', family: 4 }],
    'six.example': [{ address: '::1', family: 6 }], 'none.example': [] });
  for (const host of ['inside.example', 'mixed.example', 'six.example', 'none.example']) {
    const r = await look(createSafeLookup(dns), host, {});
    assert.equal(r.err && r.err.code, 'EPRIVATE', host);
    assert.equal(r.err.message, 'That address is not on the public internet.');
    assert.equal(r.address, undefined);
  }
});

test('a name that does not exist gives the failure of the name service', async () => {
  const gone = Object.assign(new Error('getaddrinfo ENOTFOUND nope.example'), { code: 'ENOTFOUND' });
  const r = await look(createSafeLookup(fakeDns({ 'nope.example': gone })), 'nope.example', {});
  assert.equal(r.err, gone);
});

test('the name service is asked at every lookup, so a name that changes its answer is caught', async () => {
  const answers = { 'turns.example': [{ address: '93.184.216.34', family: 4 }] }, lookup = createSafeLookup(fakeDns(answers));
  assert.equal((await look(lookup, 'turns.example', {})).address, '93.184.216.34');
  answers['turns.example'] = [{ address: '169.254.169.254', family: 4 }];
  assert.equal((await look(lookup, 'turns.example', {})).err.code, 'EPRIVATE');
});
