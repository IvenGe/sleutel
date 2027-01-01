// The computers of a chat: the environments its next message may run commands in, the main one of them, what a reply
// is offered, and whether one computer reaches more of the network than another. Pure rules that import nothing; the
// page wraps them in sandbox/envs.js, and test/unit/computers.test.js checks them under Node.

// A key is an environment id: 'e' + uid(), 'artex', or '' for Default. '#' never occurs in an id (uid() gives [a-z0-9],
// the runner's ENV_ID [A-Za-z0-9_-]), so a later second computer of one environment can be 'id#2'.
// chat.computers holds the keys switched on, in the order they were switched on, the main one last; chat.envId keeps
// the main one for older pages, which know only envId. No list: the chat follows the environment for new chats.
export const MAX_COMPUTERS = 12;
const isKey = k => typeof k === 'string' && k.length <= 64;
export const envKey = key => String(key).split('#')[0];          // the environment of a computer
// A paired device (design device-control §3.9) is a computer of a chat too: its key is its device id, 'pd-' and 16 of
// [0-9a-z], which no environment id is, and has no '#' (one device is one computer). Every other key is a sandbox.
export const kindOf = key => typeof key === 'string' && /^pd-[0-9a-z]{16}$/.test(key) ? 'device' : 'sandbox';

// Keys only, each once, in its last place (so the main one stays the main one), and the last MAX_COMPUTERS of them.
function clean(list) {
  const out = [];
  for (let i = list.length - 1; i >= 0 && out.length < MAX_COMPUTERS; i--) if (isKey(list[i]) && !out.includes(list[i])) out.unshift(list[i]);
  return out;
}

// The computers switched on for the next message, the main one last. forNew: the environment for new chats ('' Default).
export function computersOf(chat, forNew = '') {
  if (chat && Array.isArray(chat.computers)) {
    const list = clean(chat.computers);
    // This page always writes the main one into envId. An older page knows only envId: a chat it moved has an envId
    // that is not the last of the list (outside it, or one switched on already), and that one is the main one, where
    // the older page runs the chat: it goes last (clean keeps a key in its last place), and nothing else goes.
    // An empty list stays empty: none switched on, whatever envId says.
    return list.length && typeof chat.envId === 'string' && list[list.length - 1] !== chat.envId ? clean([...list, chat.envId]) : list;
  }
  if (chat && typeof chat.envId === 'string') return [chat.envId];  // a chat of an older page, or pinned by one
  return [typeof forNew === 'string' ? forNew : ''];                // follows the environment for new chats
}
export const mainOf = (chat, forNew) => { const l = computersOf(chat, forNew); return l.length ? l[l.length - 1] : null; };

// When each computer of a chat was last switched on or off, { key: ms } (chat.computersAt), as switched writes it when
// it is given the time. Two copies merged without a base need it (mergeSwitches): without it a computer switched off on
// one device cannot be told from one the other device has on. The newest STAMPS of them are kept.
const STAMPS = 24;
export function stampsOf(chat) {
  const s = chat && chat.computersAt, out = {};
  if (!s || typeof s !== 'object' || Array.isArray(s)) return out;
  for (const [k, v] of Object.entries(s)) if (isKey(k) && Number.isFinite(v)) out[k] = v;
  return out;
}
const latest = s => Object.fromEntries(Object.entries(s).sort((x, y) => y[1] - x[1]).slice(0, STAMPS));

// What to write when one is switched on (it goes last: it becomes the main one) or off. With none left, envId is not
// written, so an older page goes on running the chat where it ran. now: the time of the switch, for computersAt.
export function switched(chat, key, on, forNew, now) {
  const rest = computersOf(chat, forNew).filter(k => k !== key), computers = clean(on ? [...rest, key] : rest);
  const at = Number.isFinite(now) && isKey(key) ? { computersAt: latest({ ...stampsOf(chat), [key]: now }) } : {};
  return computers.length ? { computers, envId: computers[computers.length - 1], ...at } : { computers, ...at };
}

// The computers of two copies of a chat merged without a base (core/sync-rules.js mergeChat, as Release 1 merges a chat
// changed on both devices): for each computer, the copy that switched it last says whether it is on, so that one
// switched off on one device stays off whatever the other device wrote meanwhile. One that neither copy switched with
// a time (a page that writes none, a pin) is on when either copy has it, as a set merges. The order is the order they
// were switched on, by that time (those without one first, in theirs' order and then what only mine has), so the main
// one is the one switched on last. A copy without a list adds nothing and takes nothing away.
export function mergeSwitches(mine, theirs) {
  const listOf = c => c && Array.isArray(c.computers) ? clean(c.computers) : null, M = listOf(mine), T = listOf(theirs);
  if (!M || !T) return T || M || undefined;
  const sm = stampsOf(mine), st = stampsOf(theirs), when = k => Math.max(sm[k] || 0, st[k] || 0);
  const on = [...T, ...M.filter(k => !T.includes(k))].filter(k => {
    const a = sm[k] || 0, z = st[k] || 0;
    return a > z ? M.includes(k) : z > a ? T.includes(k) : true;
  });
  return on.map((k, i) => [k, i]).sort((x, y) => when(x[0]) - when(y[0]) || x[1] - y[1]).map(([k]) => k);
}
// The times of two copies as one: each computer's latest.
export function mergeStamps(mine, theirs) {
  const out = stampsOf(mine);
  for (const [k, v] of Object.entries(stampsOf(theirs))) if (!(out[k] >= v)) out[k] = v;
  return latest(out);
}

// What one reply is offered: of those switched on, the ones that can run (available(key): its environment exists, or
// the device is paired; a computer of Default, '' or a later '#2', always), the last `limit` sandboxes and the last
// `devices` paired devices of them, in the order switched on, so the main one stays. Devices do not count against the
// sandboxes: the server keeps no sandbox for them. With none available: the main one alone, so that the model and the
// person get today's refusal texts. An empty list offers nothing. limit: how many sandboxes the server lets one person
// have; 3 while it does not say. devices: how many paired devices one message can use (design device-control 1.4).
export function offerOf(list, available, limit = 3, devices = 3) {
  if (!Array.isArray(list)) return [];
  const n = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 3, d = Number.isFinite(devices) ? Math.max(1, Math.floor(devices)) : 3;
  const can = list.filter(k => envKey(k) === '' || available(k));
  const keep = new Set([...can.filter(k => kindOf(k) === 'sandbox').slice(-n), ...can.filter(k => kindOf(k) === 'device').slice(-d)]);
  const ok = can.filter(k => keep.has(k));
  return ok.length ? ok : list.slice(-1);
}

// The first command of a chat that follows the default pins what this reply was offered (never the default of later).
// A chat that has a list, also an empty one, is never pinned: its switches say where it runs. Nor is a chat with an
// envId (an older page pinned or moved it): it follows no default, and without a list a later move by an older page
// still moves it instead of adding a computer. For that reason one computer is pinned the way an older page pins it,
// by envId alone: a person who never touched a switch never gets a second computer from an older page's move. Several
// are pinned as a list, the main one last.
export function pinOf(chat, keys) {
  const computers = !chat || Array.isArray(chat.computers) || typeof chat.envId === 'string' || !Array.isArray(keys) ? [] : clean(keys);
  if (!computers.length) return null;
  return computers.length === 1 ? { envId: computers[0] } : { computers, envId: computers[computers.length - 1] };
}

// The computers that ran commands in a chat, in the order of first use, from the steps of the messages it shows. A
// step written by an older page names no computer and is left out.
export function usedIn(chat) {
  const out = [];
  for (const m of chat && Array.isArray(chat.messages) ? chat.messages : [])
    for (const st of m && Array.isArray(m.steps) ? m.steps : [])
      if (st && st.t === 'cmd' && typeof st.computer === 'string' && !out.includes(st.computer)) out.push(st.computer);
  return out;
}

// Whether environment b reaches more of the network than a: none < limited < open; between two limited ones, b reaches
// more when it allows a host, or the package registries, that a does not. Takes { net, hosts, registries } as the page
// keeps them; without a net it is none, as the page and the server read it. A host is read as the runner reads it
// (runner/lib/hosts.js parseRule): any entry as its text, "*.example.com" as every name under example.com, and without
// a port as ports 443 and 80. A list with an entry the runner refuses never runs: the runner refuses the environment.
// Where it cannot tell (a registry host that one lists by name and the other through the registries), it says more:
// the question that follows is then asked once too often, never once too few.
// A paired device ranks above open (design device-control 2.6): it has the person's own network and their own files and
// programs, so a command there after a sandbox's output asks first, whatever that sandbox could reach.
const NETS = ['none', 'limited', 'open', 'device'];
const netOf = e => Math.max(0, NETS.indexOf(e && e.net));
function ruleOf(raw) {
  let s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''), port = 0;
  const pm = /:(\d{1,5})$/.exec(s);
  if (pm) { port = +pm[1]; s = s.slice(0, pm.index); }
  s = s.replace(/\.$/, '');
  const sub = s.startsWith('*.');
  if (sub) s = s.slice(2);
  return s && !s.includes('*') ? { host: s, sub, port } : null;
}
const rulesOf = e => (Array.isArray(e.hosts) ? e.hosts : []).map(ruleOf).filter(Boolean);
// Whether one of a's rules lets through every name of rule s on port p.
const allows = (rules, s, p) => rules.some(r => (r.port ? r.port === p : p === 443 || p === 80)
  && (r.sub ? s.host.endsWith('.' + r.host) || (s.sub && s.host === r.host) : !s.sub && s.host === r.host));
export function reachesMore(b, a) {
  const nb = netOf(b), na = netOf(a);
  if (nb !== na || NETS[nb] !== 'limited') return nb > na;
  if (b.registries && !a.registries) return true;
  const theirs = rulesOf(a);
  return rulesOf(b).some(s => (s.port ? [s.port] : [443, 80]).some(p => !allows(theirs, s, p)));
}

// What the reach rule reads of a computer: a paired device { net: 'device' }, Default (key '' or '#2') the network the
// default sandbox has (defaultNet), an environment what envOf(key) gives (its settings), and one that is gone null.
// The device comes first: a device key is no environment, and must never be read as Default, which is what a key that
// names no environment would otherwise fall back on. device: whether the page counts the key as a device (it does not
// while the server names no release of the client: then it is an environment that is gone).
export function factsOf(key, envOf, defaultNet, device = kindOf(key) === 'device') {
  if (device) return { net: 'device' };
  if (envKey(key) === '') return { net: defaultNet };
  return (envOf && envOf(key)) || null;
}
// Whether a command on computer b could carry out what the chat read from computer a: a was a device, and b has a
// network (limited or open) or is a device too (design device-control 2.6). b and a are facts as factsOf gives them; that
// b is another computer than a is the caller's to know. A sandbox without network can send it nowhere; the output of a
// sandbox is the reach rule's (reachesMore), not this one's. A workspace that all chats of an environment share (scope
// 'shared') carries it to those chats, also without a network: they have no step of the device, and may have connectors
// and web search.
export const carriesOut = (b, a) => !!a && a.net === 'device' && !!b && (['limited', 'open', 'device'].includes(b.net) || b.scope === 'shared');

// The computers whose output (or screen) went back to the model in a chat, from the steps it keeps, in the order of first
// use: of the replies before reply msg, or of all of them when msg is not given or not in the chat. A command came back
// when its step has an output (a setup that failed gave its log); a refusal, a skip or a stop has none. The model reads
// the whole chat in every reply, so what an earlier reply read can act in this one, also after a reload. A step that
// names no computer (a reply with one computer, an older page) was on a sandbox that cannot be named now: UNNAMED, as no
// device ever runs a command without its name on the step.
export const UNNAMED = '?';
const cameBack = (st, files = true) => !!st && typeof st === 'object' && (st.t === 'cmd' ? typeof st.output === 'string' : st.t === 'screen' ? !!st.done && !st.error && !st.skipped && !st.stopped : files && st.t === 'files' && st.read === true);
export function seenBefore(chat, msg, { files = true } = {}) {
  const list = chat && Array.isArray(chat.messages) ? chat.messages : [], end = msg && list.includes(msg) ? list.indexOf(msg) : list.length, out = [];
  for (const m of list.slice(0, end))
    for (const st of m && Array.isArray(m.steps) ? m.steps : [])
      if (cameBack(st, files)) { const k = typeof st.computer === 'string' ? st.computer : UNNAMED; if (!out.includes(k)) out.push(k); }
  return out;
}

// The one device whose screen (and mouse and keyboard) a reply offers (design device-control 1.4: one screen per reply):
// the main computer when it is a device that shows its screen, else the last device switched on that does. keys: the
// computers of the reply in the order switched on, the main one last; facts(key): what is known of each, a device's
// { net: 'device', screen: true } when it reports screen or input and not both off. null: none.
export function screenOf(keys, facts) {
  for (const k of Array.isArray(keys) ? [...keys].reverse() : []) {
    const f = facts(k);
    if (f && f.net === 'device' && f.screen === true) return k;
  }
  return null;
}
