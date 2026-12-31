'use strict';
// The sandbox computer, seen from the API: commands from the chat model run in a locked-down container, which a
// separate service (the runner, see runner/runner.js) looks after. The API only passes requests on: it checks
// who asks, puts the owner's name on the request, cuts every field to size and gives back what the runner
// answered. The browser says which environment a command runs in; the runner checks and caps everything in it.
// Not here: the log of what ran (audit.js), and the sandbox itself (the runner).
const path = require('path');
const { isId } = require('./ids');

// runnerUrl, runnerToken: where the runner is and the secret it wants. fetch: what makes the request.
// allowed(email): may this person run one more command? record(dir, what, fwd, status, buf): writes in the user's log.
// What a runner that does not say it offers what a request needs (needs below) is answered with.
const CANNOT = {
  'stop-chat': 'The sandbox of this server cannot stop the sandboxes of one chat. Run install.sh on the server again.',
  'plain-run': 'The sandbox of this server cannot run a command without the login profile. Run install.sh on the server again.',
};
module.exports = function createSandbox({ runnerUrl, runnerToken, fetch, allowed, record, timeoutMs = 110000 }) {
  const envOf = b => b.env && typeof b.env === 'object' && !Array.isArray(b.env) ? b.env : undefined;
  // The kinds of request, by the last part of their address. For each kind:
  //   forward(b, who): what the runner gets. b: what the browser sent; who: { owner, box, session, email }.
  //   refuse(b, who): when there is one, it is asked first; it gives [status, message] to stop the request there.
  //   logged: the answer of the runner is written in the user's log; loggedWhenLeft: so is a caller who gave up.
  //   attachment: the answer is a file to save, not something to show.
  //   needs(fwd): when it gives a name, the request goes on only to a runner whose /status lists that feature.
  const kinds = {
    run: {
      logged: true, loggedWhenLeft: true,
      refuse(b, { session, email }) {
        if (!session) return [400, 'session'];
        if (!allowed(email)) return [429, 'Too many commands in a minute. Wait a moment.'];
        const env = envOf(b);
        if (env && JSON.stringify(env).length > 65536) return [400, 'The description of this environment is too large.'];
        return null;
      },
      // private: the command comes from a private chat, so the log keeps neither it nor the chat (audit.js). Only true
      // counts, and the field goes along only then: the runner ignores it, and every other run reaches it as before.
      // plain: a prefix kept in the environment let the command through without a question, so the runner runs it
      // without the login profile and with a fixed PATH (runner/lib/run.js). Only true counts, as for private.
      // A plain run goes on only to a runner that runs it so ('plain-run', runner/lib/run.js): an older one would run it
      // in a login shell, where what an earlier command planted runs in its place, while the page asked nobody.
      needs: fwd => (fwd.plain ? 'plain-run' : ''),
      forward: (b, { owner, session }) => ({ owner, session, command: String(b.command || ''), timeout: Math.min(90, Math.max(1, +b.timeout || 60)), internet: !!b.internet, files: Array.isArray(b.files) ? b.files.slice(0, 30) : [],
        env: envOf(b), gen: typeof b.gen === 'string' ? b.gen.slice(0, 40) : undefined, has: Math.max(0, Math.min(1000, +b.has || 0)), ...(b.private === true ? { private: true } : {}), ...(b.plain === true ? { plain: true } : {}) }),
    },
    file: { attachment: true, forward: (b, { owner, box, session }) => ({ owner, box, session, path: String(b.path || '') }) },
    log: { forward: (b, { owner, box }) => ({ owner, box }) },
    // A stop names one sandbox (box), one environment (env), one chat (session), a chat in one environment, or
    // nothing, which is everything of the user. A chat that is named but is not a chat id is refused: passed on
    // without it, a stop meant for one chat would stop everything. The session only goes along when there is one,
    // so a stop without a chat reaches the runner exactly as before. A runner older than stopping by chat reads the
    // session as nothing at all, and so a stop of one chat as a stop of everything, shared workspaces too: a stop with
    // a chat goes on only to a runner that says it stops by chat ('stop-chat', runner/lib/status.js), asked every time,
    // as the runner can be put back to an older version while the API runs.
    stop: {
      logged: true,
      refuse: (b, { session }) => (b.session != null && !session ? [400, 'This is not the id of a chat.'] : null),
      needs: fwd => (fwd.session ? 'stop-chat' : ''),
      forward: (b, { owner, box, session }) => ({ owner, box, env: typeof b.env === 'string' ? b.env.slice(0, 64) : undefined, ...(session ? { session } : {}), wipe: !!b.wipe }),
    },
    // chats: this API passes the chat of a stop on, so the runner may offer stop by chat. An older API does not say so,
    // and the runner then does not offer it: such an API would pass a stop by chat on as a stop of everything.
    // plain: this API passes on that a command runs as a plain run, so the runner may offer it ('plain-run'); an older
    // API would drop it, and the page would let commands through without a question that then run as any other.
    status: { forward: (b, { owner }) => ({ owner, detail: !!b.detail, chats: true, plain: true }) },
  };

  const routes = [
    ['POST', new RegExp('^/sandbox/(' + Object.keys(kinds).join('|') + ')$'), async ({ email, account: a, match, body, reply, res }) => {
      if (!runnerUrl || !runnerToken) return reply(503, { error: 'The sandbox is not installed on the server. Run install.sh again.' });
      const b = await body(), owner = path.basename(a.dir), what = match[1], kind = kinds[what];
      const box = typeof b.box === 'string' ? b.box.slice(0, 64) : undefined, session = isId(b.session) ? b.session : undefined;
      const who = { owner, box, session, email }, no = kind.refuse ? kind.refuse(b, who) : null;
      if (no) return reply(no[0], { error: no[1] });
      const fwd = kind.forward(b, who);
      // When the browser gives up on a command (the user pressed Stop), the runner is told by closing its request too:
      // it then stops the command instead of letting it run on in the sandbox.
      const left = new AbortController();
      res.on('close', () => { if (!res.writableEnded) left.abort(); });
      const ask = (to, body) => fetch(runnerUrl + '/' + to, { method: 'POST', headers: { 'content-type': 'application/json', 'x-runner-token': runnerToken }, body: JSON.stringify(body), signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), left.signal]) });
      // What the runner must say it offers first (needs above), with the question its status route gets from a page. Nothing
      // is logged on this way: nothing was stopped. A runner that cannot be asked is not reachable, as for any request.
      const needs = kind.needs ? kind.needs(fwd) : '';
      if (needs) {
        let has;
        try {
          const s = await ask('status', kinds.status.forward({}, who));
          if (!(s.status >= 200 && s.status < 300)) throw new Error('status ' + s.status);
          const j = JSON.parse(Buffer.from(await s.arrayBuffer()).toString('utf8'));
          has = !!j && Array.isArray(j.features) && j.features.includes(needs);
        } catch (e) {
          if (left.signal.aborted) return;
          if (!(e instanceof SyntaxError)) return reply(502, { error: 'The sandbox service is not reachable.' });
          has = false;
        }
        if (!has) return reply(501, { error: CANNOT[needs] });
      }
      let r, buf;
      try {
        r = await ask(what, fwd);
        // A file is passed on as the runner sends it (passOn, below); every other answer, and a file the runner refuses
        // (a short JSON error), is read whole.
        if (!(kind.attachment && r.status >= 200 && r.status < 300)) buf = Buffer.from(await r.arrayBuffer());
      } catch (e) {
        // The runner took the request but did not answer in time: a command may have run, at least in part, so it is logged.
        // The page is told the same (lost), so that it says the command may have run, not that it could not run, and the
        // model checks before it runs it again (web/app/sandbox/tool.js runOn).
        const late = !left.signal.aborted && e && e.name === 'TimeoutError', secs = Math.round(timeoutMs / 1000);
        if (late && kind.logged) record(a.dir, what, fwd, 504, Buffer.from(JSON.stringify({ error: `no answer within ${secs} seconds; it may have run in part` })));
        if (late && what === 'run') return reply(504, { error: `The sandbox did not answer within ${secs} seconds, so the command may have run in part.`, lost: true });
        // So is a command whose request may have reached the runner: the connection broke after it went (the runner
        // restarted in the middle of a command, say), or the answer broke off while it was read. Only a failure that shows
        // the request never got there (neverThere) is a runner that cannot be reached, as is any other kind of request.
        if (!left.signal.aborted && !late && what === 'run' && !neverThere(e)) {
          record(a.dir, what, fwd, 502, Buffer.from(JSON.stringify({ error: 'no answer from the sandbox; it may have run in part' })));
          return reply(502, { error: 'The sandbox stopped answering while it ran the command, so the command may have run in part.', lost: true });
        }
        if (!left.signal.aborted) return reply(502, { error: 'The sandbox service is not reachable.' });
        if (kind.loggedWhenLeft) record(a.dir, what, fwd, 499, Buffer.from(JSON.stringify({ error: 'cancelled before it ended' })));
        return;
      }
      if (!buf) return passOn(r, res);
      if (kind.logged) record(a.dir, what, fwd, r.status, buf);
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(kind.attachment ? { 'content-disposition': 'attachment' } : {}) });
      return res.end(buf);
    }],
  ];
  return { routes };
};

// A request that never got to the runner, by the code Node gives its failure (fetch puts it on its cause): the connection
// was refused, there is no such host (the runner's container is not there) or no route to it, or it could not be made in
// time; or fetch would not use its port at all (a runner address on one of fetch's bad ports, such as 6000: its cause
// says 'bad port' and has no code). Every other failure of a request that went may have reached it.
const NEVER_THERE = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);
const neverThere = e => !!e && (NEVER_THERE.has(e.cause && e.cause.code) || NEVER_THERE.has(e.code)
  || (e.name === 'TypeError' && !!e.cause && e.cause.message === 'bad port'));

// A file of the sandbox can be 50 MB (runner/lib/files.js) and several can be fetched at once, so it goes to the caller
// piece by piece as the runner sends it: the API never holds it whole. A caller that reads slowly holds the runner back
// (drain). A runner that breaks off before the end breaks off the answer too, so that a cut file is never taken for a
// whole one; a caller who leaves stops the runner (the route closes its request), and nothing more is written. The
// runner's length goes along only for a body as it came: one that came compressed (content-encoding) fetch hands on
// decoded, longer than that length, so it goes without one.
async function passOn(r, res) {
  const length = r.headers.get('content-length'), sized = /^\d+$/.test(length || '') && !r.headers.get('content-encoding');
  res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/octet-stream', ...(sized ? { 'content-length': length } : {}),
    'content-disposition': 'attachment', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' });
  const drained = () => new Promise(go => { const on = () => { res.off('drain', on); res.off('close', on); go(); }; res.on('drain', on); res.on('close', on); });
  try {
    for await (const piece of r.body || []) {
      if (res.destroyed) return;
      if (!res.write(piece)) await drained();
    }
  } catch { res.destroy(); return; }
  if (!res.destroyed) res.end();
}
