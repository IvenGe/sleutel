#!/usr/bin/env node
'use strict';
// A stand-in for curl, for the tests of install.sh: it answers the way the nginx of the pretend server would (see
// fake-docker.js). The page, its scripts, the manifest and the service worker come from the folder the installer
// wrote them to; /api/ and /share/ depend on whether the pretend sleutel_api runs and on the vhost having the route.
const fs = require('fs'), path = require('path');

const WORLD = process.env.FAKE_WORLD, state = JSON.parse(fs.readFileSync(path.join(WORLD, 'state.json'), 'utf8')), faults = state.faults || {};
const args = process.argv.slice(2);
let format = null, toNowhere = false, url = '';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '-w') format = args[++i];
  else if (args[i] === '-o') toNowhere = args[++i] === '/dev/null';
  else if (args[i] === '-m' || args[i] === '-H') i++;
  else if (!args[i].startsWith('-')) url = args[i];
}
const nginx = state.containers.nginx_schreiffaut_webserver, api = state.containers.sleutel_api;
const site = path.join(nginx.mounts['/usr/share/nginx/html'], 'sleutel'), conf = path.join(nginx.mounts['/etc/nginx'], 'conf.d', 'sleutel.conf');
const vhost = fs.existsSync(conf) ? fs.readFileSync(conf, 'utf8') : '';
const p = new URL(url).pathname, file = path.join(site, p === '/' ? 'index.html' : p);
const apiUp = !!api && api.status === 'running' && api.answers;

let code = 200, type = 'text/html', body = '';
if (faults.nginxDown || !vhost) process.exit(7);                                           // nothing listens
else if (p.startsWith('/api/') && vhost.includes('location /api/')) {
  type = 'application/json';
  if (!apiUp) { code = 502; type = 'text/html'; body = '<h1>502 Bad Gateway</h1>'; }
  else if (p === '/api/health') body = '{"ok":true}';
  else if (p === '/api/me') { const dev = api.env.some(e => e.startsWith('DEV_EMAIL=') && e.length > 10); code = dev ? 200 : 401; body = dev ? '{"email":"dev"}' : '{"error":"Not signed in through Cloudflare Access"}'; }
  else { code = 404; body = '{"error":"Not found"}'; }
}
else if (p.startsWith('/share/') && vhost.includes('location /share/')) { code = apiUp ? 404 : 502; body = 'This shared chat no longer exists.'; }
else if (fs.existsSync(file) && fs.statSync(file).isFile()) { type = { '.js': 'application/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png' }[path.extname(file)] || 'text/html'; body = fs.readFileSync(file, 'utf8'); }
else if (/^\/(app|icons)\/|^\/(sw\.js|manifest\.webmanifest)$/.test(p)) { code = 404; body = '<h1>404 Not Found</h1>'; }
else body = fs.existsSync(path.join(site, 'index.html')) ? fs.readFileSync(path.join(site, 'index.html'), 'utf8') : '';      // try_files ... /index.html

if (!toNowhere) process.stdout.write(body);
if (format) process.stdout.write(format.replace('%{http_code}', String(code)).replace('%{content_type}', type).replace(/\\n/g, '\n'));
