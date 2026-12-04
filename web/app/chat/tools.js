// The tools the page runs for the model, such as the sandbox's run_command: which ones a reply offers, what the
// system text says about them, how a call is shown, and running the calls of one round. A new tool is a module that
// exports one object of the shape below, and an entry in the list main.js hands to configureSend.
//
// A tool:
//   name, description, parameters   what the model is told (chat/formats/index.js, ctx.tools)
//   available(turn)        whether this reply may offer it
//   hint(turn)             what the system text says about it ('' for nothing), or a promise of that text
//   look()                 the step that shows a call of it while its input is not known yet
//   show(turn, st, input)  the input of a call is known: show it in that step
//   run(turn, call)        runs one call { id, name, input, st } and gives what the model is told back (or a promise of it)
//   rounds                 how many rounds of calls a reply may have and still run it
//   overLimit              what the model is told instead of the result of a call past that limit
import { waits } from './turn.js';

let tools = [];
export function setTools(list) { tools = list; }

// A step of the system text (chat/turn.js): the tools this reply may use are offered, and their hints end the text.
export function offerTools(turn, text) {
  turn.tools = tools.filter(t => t.available(turn) && !turn.options.noTools);
  const hints = turn.tools.map(t => t.hint(turn)), join = list => [text, ...list].filter(Boolean).join('\n\n');
  return hints.some(waits) ? Promise.all(hints).then(join) : join(hints);
}

// A call is shown by the tool it names. Until the name is known, and for a name that no tool has, the first tool
// offered shows it; with nothing offered, the first tool there is.
const PLAIN = { look: () => ({ t: 'tool', server: '', name: '', input: '' }), show() {} };
const ownerOf = (turn, name) => turn.tools.find(t => t.name === name) || turn.tools[0] || tools[0] || PLAIN;
export const callStep = (turn, name) => ownerOf(turn, name).look();
export const showCall = (turn, st, input, name) => ownerOf(turn, name).show(turn, st, input);

// A call of a tool that was not offered is answered without running anything.
function unknown(c) {
  const st = c.st || {};
  st.done = false; st.error = 'Unknown tool'; st.done = true;
  return `Unknown tool: ${c.name}`;
}

// One round of calls, the n-th of this reply, one call after the other. Past the limit of its tool a call is not
// run and the model is told to answer with what it has; a model that still calls after that is not asked again.
export async function runCalls(turn, calls, n) {
  const results = []; let stop = false;
  for (const c of calls) {
    const tool = turn.tools.find(t => t.name === c.name), judge = tool || turn.tools[0];
    if (n > judge.rounds) { results.push(judge.overLimit); if (n > judge.rounds + 1) stop = true; continue; }
    results.push(tool ? await tool.run(turn, c) : unknown(c));
  }
  return { results, stop };
}
