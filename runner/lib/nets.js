'use strict';
// The kinds of network a sandbox can have. A new kind is a new entry here; the other parts never ask which kind
// it is, they ask the entry.
//   none     no network at all
//   limited  only the hosts on the environment's list, through the egress proxy (see egress.js)
//   open     the public internet (a separate Docker network; the host firewall keeps it away from this server and
//            from private addresses)
// Every entry has the same members, so one can stand in for another:
//   refusal()            why this server cannot give this network right now ('' when it can)
//   hosts(e)             the list of hosts an environment (as it was asked for) ends up with; throws a 400
//   env                  variables the user's commands get
//   cmd                  what the sandbox's container runs
//   network              the Docker network of the container
//   binds(name)          folders of the host for the container, as a piece of Docker's HostConfig
//   use(name, spec)      called before the sandbox is made, and before each use of one that is there; may give a
//                        promise, which the command waits for
//   door, doorError(n)   shell text added to the command that prepares a sandbox, and what its exit code n means
//   refused(name, since) destinations that were refused since a moment in time
const { parseRule, REGISTRIES } = require('./hosts');
const { fail } = require('./util');

// The most hosts the user may put on the list of an environment; the package registries come on top.
const MAX_HOSTS = 300;
// In a sandbox with "limited" network, this turns the proxy socket into an HTTP proxy on 127.0.0.1:3128.
// The programs a sandbox starts with (cmd below, and these) are named by their folder: they are looked up in the
// PATH of the image, which puts the user's own folders (~/.local/bin) first, so a program of the same name that a
// command put there would run in their place when the sandbox is made or started again, also for a command a kept
// prefix let through (run.js plain runs).
const FORWARD = 'while :; do /usr/bin/socat TCP4-LISTEN:3128,bind=127.0.0.1,reuseaddr,fork,max-children=128 UNIX-CONNECT:/run/egress/proxy.sock 2>/dev/null; /bin/sleep 1; done & exec /bin/sleep infinity';
const PROXY_ENV = ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'].map(k => `${k}=http://127.0.0.1:3128`).concat('NO_PROXY=localhost,127.0.0.1,::1', 'no_proxy=localhost,127.0.0.1,::1', 'NODE_USE_ENV_PROXY=1');

// ALLOW_OPEN: whether "open" is allowed on this server. NET: the Docker network for it. egress: the folder shared
// with the egress proxy (see egressdir.js). Returns a Map of name -> entry.
module.exports = function createNets({ ALLOW_OPEN, NET, egress }) {
  // The exit codes with which preparing a sandbox can stop at the door. Only the door of "limited" ends with them,
  // but the runner has always read them the same way for every sandbox, so every kind gives the same answer.
  const doorError = n => n === 3 ? fail(409, 'The image of this environment cannot use the limited network (it has no socat). Rebuild the sandbox images with install.sh.')
    : n === 4 ? fail(503, 'The network proxy on the server did not open up for this sandbox. Try again; if it keeps happening, look at the sleutel_egress container.') : null;
  const none = {
    refusal: () => '', hosts: () => [], env: [], cmd: ['/bin/sleep', 'infinity'], network: 'none', binds: () => ({}),
    use: () => {}, door: '', doorError, refused: () => [],
  };
  const limited = {
    ...none,
    refusal: () => egress.up() ? '' : egress.installed ? 'Limited network access is not available right now: the network proxy on the server is not running.' : 'Limited network access is not installed on this server. Run install.sh again.',
    hosts(e) {
      const asked = Array.isArray(e.hosts) ? e.hosts : [], rules = [];
      // A longer list is refused, not cut short: the hosts at its end would be refused later without a word.
      if (asked.length > MAX_HOSTS) throw fail(400, `The network list can have at most ${MAX_HOSTS} hosts; this one has ${asked.length}. Remove the ones that are not needed.`);
      for (const h of [...(e.registries ? REGISTRIES : []), ...asked]) {
        const r = parseRule(h); if (!r) throw fail(400, `"${String(h).slice(0, 80)}" is not a host name the network list can use. Write it like example.com or *.example.com.`);
        if (!rules.includes(r.text)) rules.push(r.text);
      }
      return rules;
    },
    env: PROXY_ENV,
    cmd: ['/bin/sh', '-c', FORWARD],
    binds: name => ({ Binds: [`${egress.hostPath(name)}:/run/egress:ro`] }),
    use: (name, spec) => egress.writePolicy(name, spec),          // the list of hosts may have changed
    // Also wait until the egress proxy has opened this sandbox's socket (it looks twice a second). Its exit codes
    // are the ones doorError knows.
    door: ' && { command -v socat >/dev/null || exit 3; } && { n=0; until [ -S /run/egress/proxy.sock ]; do n=$((n+1)); [ $n -gt 80 ] && exit 4; sleep 0.1; done; }',
    refused: (name, since) => egress.blockedSince(name, since),
  };
  const open = { ...none, refusal: () => ALLOW_OPEN ? '' : 'Open internet access for sandboxes is turned off on this server.', network: NET };
  return new Map([['none', none], ['limited', limited], ['open', open]]);
};
