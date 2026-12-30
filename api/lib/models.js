'use strict';
// Asking a model service one question and reading its answer. Scheduled tasks use this (a chat in the browser
// talks to the services itself). The services differ in how a question is written and how the answer comes back:
// each way is one entry in FORMATS, and SPEAKS says which service uses which.
// Not here: what is asked, and what happens with the answer (tasks.js).

// Every format has the same two functions.
//   request({ base, key, model, system, prompt, web }) gives what to send: { url, headers, body }.
//   answer(j) reads what the service sent back and gives { text, usage: { in, out }, sources: [{ url, title }] }; the
//   usage of Claude also says searches, the web searches it made, when there were any.
const FORMATS = {
  // The Messages format of Anthropic. With web: the model may search the web.
  messages: {
    request({ base, key, model, system, prompt, web }) {
      const body = { model, max_tokens: 8000, system: system || undefined, messages: [{ role: 'user', content: prompt }] };
      if (web) body.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }];
      return { url: base + '/messages', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body };
    },
    answer(j) {
      const text = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
      const sources = []; (j.content || []).forEach(b => (b.citations || []).forEach(c => { if (c.url && !sources.some(x => x.url === c.url)) sources.push({ url: c.url, title: c.title || c.url }); }));
      // How many times it searched the web, when it did: each search costs the site's key a cent (ledger.js).
      const searches = j.usage && j.usage.server_tool_use && j.usage.server_tool_use.web_search_requests;
      return { text, usage: { in: (j.usage && j.usage.input_tokens) || 0, out: (j.usage && j.usage.output_tokens) || 0, ...(typeof searches === 'number' && searches > 0 ? { searches } : {}) }, sources };
    },
  },
  // The Responses format of OpenAI: the one in which its models can search the web, and here they always may.
  responses: {
    request({ base, key, model, system, prompt }) {
      return { url: base + '/responses', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: { model, instructions: system || undefined, input: prompt, tools: [{ type: 'web_search' }] } };
    },
    answer(j) {
      const parts = (j.output || []).filter(o => o.type === 'message').flatMap(o => o.content || []).filter(c => c.type === 'output_text');
      const sources = []; parts.forEach(c => (c.annotations || []).forEach(a => { if (a.url && !sources.some(x => x.url === a.url)) sources.push({ url: a.url, title: a.title || a.url }); }));
      return { text: parts.map(c => c.text).join(''), usage: { in: (j.usage && j.usage.input_tokens) || 0, out: (j.usage && j.usage.output_tokens) || 0 }, sources };
    },
  },
  // Chat completions, which nearly every service understands. No web search; what a model thought out loud is left out.
  chat: {
    request({ base, key, model, system, prompt }) {
      return { url: base + '/chat/completions', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: { model, messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }] } };
    },
    answer(j) {
      return { text: ((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '').replace(/<think>[\s\S]*?<\/think>\s*/g, ''), usage: { in: (j.usage && j.usage.prompt_tokens) || 0, out: (j.usage && j.usage.completion_tokens) || 0 }, sources: [] };
    },
  },
};
// Which format a service speaks: for a plain question, and for one that may search the web. A service that is not
// named here speaks chat completions for both, so a new service of that kind needs no line here.
const SPEAKS = { anthropic: { plain: 'messages', web: 'messages' }, openai: { plain: 'chat', web: 'responses' } };
const formatOf = (service, web) => FORMATS[(Object.hasOwn(SPEAKS, service) ? SPEAKS[service] : { plain: 'chat', web: 'chat' })[web ? 'web' : 'plain']];

// Why a service said no, in its own words, when it gave any: { error: { message } } is what the services send, and
// { error: 'text' } what some programs that speak for a model send. Nothing when there is no such text.
function reasonOf(j) {
  const e = j && j.error, said = e && typeof e === 'object' ? e.message : e;
  return typeof said === 'string' ? said.trim() : '';
}

// A failure in words for the user, with what a scheduled task goes by besides (tasks.js): the number of the error the
// service answered with (status), that the model took too long (timedOut), or that the service could not be reached
// (unreachable). A failure without them (no key, an answer that cannot be read) would fail the same way again.
const failure = (message, facts) => Object.assign(new Error(message), facts);

// fetch: what makes the request. bases: the address of every service that can be asked. siteKeys: the keys of the
// site itself, per service, for users who saved none. log(...): where the server writes down what the user only
// hears of in a sentence.
function createModels({ fetch, bases, siteKeys, timeoutMs = 240000, log = () => {} }) {
  // keys: the user's own keys, per service. Gives what the format's answer gives, with site: true when the key of
  // the site paid for it and not a key of the user; fails with a message for the user.
  async function ask(keys, service, model, system, prompt, web) {
    const own = keys && keys[service], key = own || (Object.hasOwn(siteKeys, service) ? siteKeys[service] : ''); if (!key) throw new Error(`No ${service} API key saved in Sleutel.`);
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const base = bases[service]; if (!base) throw new Error('This service cannot run scheduled tasks.');
      const format = formatOf(service, web), q = format.request({ base, key, model, system, prompt, web });
      // What goes wrong on the way is said in words for the user: the network's own are "fetch failed" and "This operation was aborted".
      let r; try { r = await fetch(q.url, { method: 'POST', signal: ctl.signal, headers: q.headers, body: JSON.stringify(q.body) }); }
      catch { throw ctl.signal.aborted ? failure('The model took too long to answer.', { timedOut: true }) : failure(`The ${service} service could not be reached.`, { unreachable: true }); }
      // What the service sent back, when that is a JSON object. Anything else says nothing: the page of a gateway, null, a text.
      const got = await r.json().catch(() => null), j = got && typeof got === 'object' && !Array.isArray(got) ? got : null;
      if (ctl.signal.aborted) throw failure('The model took too long to answer.', { timedOut: true });      // cut off while the answer came in: half an answer is no answer
      // A 404 is a model the service does not know: one it no longer offers, or a name typed wrong. The task's editor is
      // where it is put right, so the user hears that; what the service said goes to the log, as a wrong address of the
      // service (BASE_*) answers 404 too.
      if (r.status === 404) {
        log(`the ${service} service does not know the model ${model}:`, reasonOf(j) || 'it gave no reason');
        throw failure(`The ${service} service does not know the model “${model}”. Pick another model in the task's editor.`, { status: 404 });
      }
      if (!r.ok) throw failure(reasonOf(j) || `The ${service} service answered with error ${r.status} and gave no reason.`, { status: r.status });
      // An answer that cannot be read is a failure, not an empty answer: the task would say "done" with nothing to show
      // for it. And whatever is wrong with it, the user never gets the words of this program ("Cannot read properties of null"):
      // those go to the log, where whoever runs the server can find out why every task of a service fails.
      let answer = null, why = 'it is no JSON object';
      try { if (j) answer = format.answer(j); } catch (e) { why = e.message; }
      if (!answer) { log(`the answer of the ${service} service could not be read:`, why); throw new Error(`The ${service} service gave an answer that could not be read.`); }
      return own ? answer : { ...answer, site: true };
    } finally { clearTimeout(timer); }
  }
  return { ask, services: Object.keys(bases) };
}

module.exports = createModels;
module.exports.FORMATS = FORMATS;
module.exports.formatOf = formatOf;
