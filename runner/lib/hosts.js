'use strict';
// The rules for the list of hosts of an environment with "limited" network access: how a host on the list may be
// written, and which destinations a list lets through. The runner uses them to check a list when an environment
// asks for it, the egress proxy (egress.js) to decide about every connection. Nothing here opens a connection,
// reads a file or keeps anything.
const net = require('net');

// Hosts that package managers and git need. Added to an environment's own list when it allows "package registries".
const REGISTRIES = [
  'github.com', 'api.github.com', 'codeload.github.com', 'raw.githubusercontent.com', 'objects.githubusercontent.com',
  'release-assets.githubusercontent.com', 'media.githubusercontent.com',
  'pypi.org', 'files.pythonhosted.org',
  'registry.npmjs.org', 'registry.yarnpkg.com', 'nodejs.org',
  'proxy.golang.org', 'sum.golang.org', 'go.dev', 'golang.org', 'dl.google.com',
  'storage.googleapis.com',                                  // where the Go module proxy sends downloads of larger modules
  'crates.io', 'static.crates.io', 'index.crates.io', 'static.rust-lang.org',
];
// "github.com", "*.github.com" (subdomains only) or "example.com:8443". Without a port, 443 and 80 are allowed.
function parseRule(raw) {
  let s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  let port = 0;
  const pm = /:(\d{1,5})$/.exec(s);
  if (pm) { port = +pm[1]; s = s.slice(0, pm.index); if (port < 1 || port > 65535) return null; }
  s = s.replace(/\.$/, '');
  let sub = false;
  if (s.startsWith('*.')) { sub = true; s = s.slice(2); }
  if (s.length > 253 || /^[\d.]+$/.test(s) || !/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/.test(s)) return null;
  return { host: s, sub, port, text: (sub ? '*.' : '') + s + (port ? ':' + port : '') };
}
function matcher(rules) {
  const list = (rules || []).map(r => typeof r === 'string' ? parseRule(r) : r).filter(Boolean);
  return (host, port) => {
    const h = String(host || '').toLowerCase().replace(/\.$/, '');
    if (!h || net.isIP(h)) return false;                     // addresses are never allowed, only names
    return list.some(r => (r.port ? r.port === port : port === 443 || port === 80) && (r.sub ? h.endsWith('.' + r.host) : h === r.host));
  };
}

module.exports = { REGISTRIES, parseRule, matcher };
