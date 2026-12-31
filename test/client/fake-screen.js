'use strict';
// What the page's fake device answers to a screen job (test/helpers/fake-device.js of P5, branch pkg-device-page,
// commit 49b46eb: batchOf and screenResult, word for word but for the picture, which is a placeholder of its size here).
// test/client/linux-screen.test.js holds the real client's answers against it, so that the page of P5, which its tests
// run against the fake device, reads the real client's answers alike. Once P5 is merged, fake-device.js exports
// screenResult itself and linux-screen.test.js takes that one; this copy is then no longer read, and can go.

// How a batch goes (vectors/batch.json): the steps decide allows run; at the first step that asks, one question covers
// it and every later step that asks; a No (or no answer) ends the batch there; a refused step stops it. A step refused
// before the first that asks stops the batch before any question. Gives { question: [step indexes], steps: ['done' |
// 'denied' | 'timeout' | 'refused:<reason>' | 'not-done'] }.
function batchOf(decisions, answer) {
  const firstAsk = decisions.findIndex(d => d.result === 'ask'), firstRefuse = decisions.findIndex(d => d.result === 'refuse');
  const asked = firstAsk >= 0 && (firstRefuse < 0 || firstAsk < firstRefuse);
  const question = asked ? decisions.flatMap((d, i) => d.result === 'ask' ? [i] : []) : [];
  const steps = []; let ended = false;
  for (const d of decisions) {
    if (ended) { steps.push('not-done'); continue; }
    if (d.result === 'refuse') { steps.push('refused:' + d.reason); ended = true; continue; }
    if (d.result === 'ask' && !['once', 'chat'].includes(answer)) { steps.push(answer === 'timeout' ? 'timeout' : 'denied'); ended = true; continue; }
    steps.push('done');
  }
  return { question, steps };
}
// The steps of a screen job: a screenshot job is one step of its own. A step of a batch names its action in do.
const stepsOf = job => job.act.do === 'screenshot' ? [{ do: 'screenshot' }] : Array.isArray(job.act.steps) ? job.act.steps : [];
// The result a client posts for a screen job (PROTOCOL.md, A result): a screenshot job brings its image; a batch its
// steps up to the one that ended it (the later ones are not done, and not posted), each screenshot or zoom with its
// image; the status is done when every step was, else that of the step that ended it.
function screenResult(job, { decide = () => ({ result: 'allow', via: 'standing' }), answer = 'once', size = [1456, 819], texts = {} } = {}) {
  const steps = stepsOf(job), decisions = steps.map((s, i) => decide(s, i, job)), { question, steps: went } = batchOf(decisions, answer);
  const image = () => ({ type: 'image/png', data: 'placeholder', w: size[0], h: size[1] });
  const decision = question.length ? (['once', 'chat'].includes(answer) ? answer : null) : (decisions.find(d => d.result === 'allow') || {}).via || null;
  if (job.act.do === 'screenshot') {
    const [how] = went;
    if (how === 'done') return { status: 'done', decision, image: image() };
    const [status, reason] = how.split(':');
    return { status, decision: null, ...(reason ? { reason } : {}) };
  }
  const out = [];
  went.forEach((how, i) => {
    if (how === 'not-done') return;
    const [status, reason] = how.split(':'), s = steps[i], text = texts[i] || (status === 'done' && s.do === 'cursor_position' ? '412, 300' : undefined);
    out.push({ status, ...(reason ? { reason } : {}), ...(text ? { text } : {}), ...(status === 'done' && ['screenshot', 'zoom'].includes(s.do) ? { image: image() } : {}) });
  });
  const end = out.find(x => x.status !== 'done');
  return { status: end ? end.status : 'done', decision: end && end.status !== 'refused' ? null : decision, ...(end && end.reason ? { reason: end.reason } : {}), steps: out };
}

module.exports = { batchOf, screenResult };
