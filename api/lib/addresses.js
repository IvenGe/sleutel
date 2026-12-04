'use strict';
// Which addresses a web page may be read from: only those on the public internet. Addresses of this machine, of
// the network it is on and of other special ranges are private, so that a user cannot make the server fetch
// something only the server can reach. Not here: the reading itself (fetchpage.js).
const net = require('net');

// The eight groups of an IPv6 address as numbers, however it is written (shortened with "::", with its last part
// as an IPv4 address, with a zone after "%"); nothing when it cannot be read.
function groupsOf(ip) {
  let v = ip.split('%')[0].toLowerCase();
  const cut = v.lastIndexOf(':') + 1, last = v.slice(cut);
  if (last.includes('.')) {
    const p = last.split('.').map(Number); if (p.length !== 4 || p.some(n => !(n >= 0 && n <= 255))) return null;
    v = v.slice(0, cut) + (p[0] * 256 + p[1]).toString(16) + ':' + (p[2] * 256 + p[3]).toString(16);
  }
  const halves = v.split('::'); if (halves.length > 2) return null;
  const [head, tail] = halves.map(h => (h ? h.split(':') : [])), gap = 8 - head.length - (tail ? tail.length : 0);
  const all = tail ? (gap < 1 ? null : [...head, ...Array(gap).fill('0'), ...tail]) : head;
  return all && all.length === 8 && all.every(g => /^[0-9a-f]{1,4}$/.test(g)) ? all.map(g => parseInt(g, 16)) : null;
}

// Is this address private: anything but a host on the public internet? What cannot be read as an address is private too.
function privateIp(ip) {
  if (net.isIPv6(ip)) {
    const g = groupsOf(ip); if (!g) return true;
    const inside = (hi, lo) => privateIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);      // the IPv4 address that two groups hold
    if (g.slice(0, 5).every(n => n === 0) && g[5] === 0xffff) return inside(g[6], g[7]);        // an IPv4 address written as IPv6 (::ffff:a.b.c.d)
    // The public internet is 2000::/3. Everything else is this machine, a local network or a special range: ::1,
    // fc00::/7, fe80::/10, the old site-local fec0::/10, multicast, NAT64, and IPv4 written the old way (::a.b.c.d).
    if (g[0] < 0x2000 || g[0] > 0x3fff) return true;
    if (g[0] === 0x2002) return inside(g[1], g[2]);                                             // 6to4: a tunnel to the IPv4 address it holds
    // Ranges set apart for protocols (2001::/23, Teredo among them) and for documentation (2001:db8::/32, 3fff::/20).
    return (g[0] === 0x2001 && (g[1] < 0x200 || g[1] === 0xdb8)) || (g[0] === 0x3fff && g[1] < 0x1000);
  }
  if (!net.isIPv4(ip)) return true;
  const [a, b, c] = ip.split('.').map(Number);
  // Of 192.0.x.x only 192.0.0.x and 192.0.2.x are set apart; the rest is ordinary internet (large websites live there).
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19)) || (a === 192 && b === 88 && c === 99);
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
