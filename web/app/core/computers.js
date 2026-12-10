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
    // An older page knows only envId: a chat it moved has an envId outside the list. That one is added, as the main one.
    // An empty list stays empty: none switched on, whatever envId says.
    return list.length && typeof chat.envId === 'string' && !list.includes(chat.envId) ? clean([...list, chat.envId]) : list;
  }
  if (chat && typeof chat.envId === 'string') return [chat.envId];  // a chat of an older page, or pinned by one
  return [typeof forNew === 'string' ? forNew : ''];                // follows the environment for new chats
}
export const mainOf = (chat, forNew) => { const l = computersOf(chat, forNew); return l.length ? l[l.length - 1] : null; };

// What to write when one is switched on (it goes last: it becomes the main one) or off. With none left, envId is not
// written, so an older page goes on running the chat where it ran.
export function switched(chat, key, on, forNew) {
  const rest = computersOf(chat, forNew).filter(k => k !== key), computers = clean(on ? [...rest, key] : rest);
  return computers.length ? { computers, envId: computers[computers.length - 1] } : { computers };
}

// What one reply is offered: of those switched on, the ones that can run (available(key): its environment exists; a
// computer of Default, '' or a later '#2', always), the last `limit` of them, so the main one stays. With none
// available: the main one alone, so that the model and the person get today's refusal texts. An empty list offers
// nothing. limit: how many sandboxes the server lets one person have; 3 while it does not say.
export function offerOf(list, available, limit = 3) {
  if (!Array.isArray(list)) return [];
  const n = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 3;
  const ok = list.filter(k => envKey(k) === '' || available(k)).slice(-n);
  return ok.length ? ok : list.slice(-1);
}

// The first command of a chat that follows the default pins what this reply was offered (never the default of later).
// A chat that has a list, also an empty one, is never pinned: its switches say where it runs. Nor is a chat with an
// envId (an older page pinned or moved it): it follows no default, and without a list a later move by an older page
// still moves it instead of adding a computer.
export function pinOf(chat, keys) {
  const computers = !chat || Array.isArray(chat.computers) || typeof chat.envId === 'string' || !Array.isArray(keys) ? [] : clean(keys);
  return computers.length ? { computers, envId: computers[computers.length - 1] } : null;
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
const NETS = ['none', 'limited', 'open'];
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
