'use strict';
// Which addresses a web page may be read from: only those on the public internet. Addresses of this machine, of
// the network it is on and of other special ranges are private, so that a user cannot make the server fetch
// something only the server can reach. Not here: the reading itself (fetchpage.js).
const net = require('net');

function privateIp(ip) {
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v.startsWith('::ffff:')) return privateIp(v.slice(7));
    return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || /^ff/.test(v) || v.startsWith('64:ff9b:') || v.startsWith('2001:db8') || v.startsWith('100::');
  }
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(n => !(n >= 0 && n <= 255))) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || (a === 192 && b === 88 && p[2] === 99);
}

// Looks a name up the way a connection does (it has the shape of dns.lookup), and refuses the name when one of
// its addresses is private. dns: what looks names up (node's dns module).
// The address is checked at the moment of connecting, so a name that changes its answer (DNS rebinding) cannot slip through.
function createSafeLookup(dns) {
  return function safeLookup(host, opts, cb) {
    dns.lookup(host, { all: true }, (err, addrs) => {
      if (err) return cb(err);
      const ok = (addrs || []).filter(x => !privateIp(x.address));
      if (!ok.length || ok.length !== addrs.length) return cb(Object.assign(new Error('That address is not on the public internet.'), { code: 'EPRIVATE' }));
      if (opts && opts.all) return cb(null, ok);
      cb(null, ok[0].address, ok[0].family);
    });
  };
}

module.exports = { privateIp, createSafeLookup };
