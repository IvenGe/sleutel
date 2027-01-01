// What the three request formats have in common: reading the arguments of a tool call, showing them, a file as a data
// URL, and a tool's result that brings pictures.
export const same = x => x;
export const pretty = v => { try { return JSON.stringify(typeof v === 'string' ? JSON.parse(v) : v, null, 2).slice(0, 3000); } catch { return String(v || '').slice(0, 3000); } };
// The arguments of a tool call as the model wrote them. What is no JSON counts as no arguments at all.
export const parseArgs = text => { let input = {}; try { input = JSON.parse(text || '{}'); } catch {} return input; };
// A call of a tool that the page runs is shown as a command, with the private values the mask took out put back.
export const commandStep = () => ({ t: 'cmd', command: '' });
// A call of the screen of a paired device is a step of the screen (design device-control 4.4; ui/steps.js draws it): a
// member of Claude's computer toolset (its block says toolset_name), named by its action, or the neutral screen tool,
// whose action is in its input (sandbox/tool.js fills it in); any other call is a command, as before.
export const isScreenName = (name, toolset) => !!toolset || name === 'screen' || name === 'screen_text';
// A call of device_files (the files of a paired device, build step P11) is a step of its own, which sandbox/tool.js
// fills in: it runs no command.
export const isFilesName = name => name === 'device_files';
export const stepFor = (name, toolset) => isScreenName(name, toolset) ? { t: 'screen', act: toolset ? String(name || '') : '' } : isFilesName(name) ? { t: 'files' } : commandStep();
// A step made as a command before the name of its call was whole (Chat Completions sends it in pieces) becomes one of the
// screen once it is.
export const asScreenStep = st => { if (st && st.t === 'cmd') { st.t = 'screen'; st.act = ''; delete st.command; } return st; };
export const asFilesStep = st => { if (st && st.t === 'cmd') { st.t = 'files'; delete st.command; } return st; };
export const showCommand = (st, input, unmask) => { st.command = unmask(String(input.command || '')); };
export const dataUrl = source => `data:${source.media_type};base64,${source.data}`;

// The result of a tool call, as the page hands it to answer(): a text, as every result has always been, or, for the
// screen of a paired device (design device-control 4.3), { text, images: [{ type, data, w, h, of }], error }: of is the
// device as the model knows it, error says the action failed or was not allowed. A text goes out as it always has.
const isPicture = i => !!i && typeof i === 'object' && typeof i.type === 'string' && typeof i.data === 'string' && i.data !== '';
export const picturesOf = r => (r && typeof r === 'object' && Array.isArray(r.images) ? r.images.filter(isPicture) : []);
export const textOf = r => (r && typeof r === 'object' ? (typeof r.text === 'string' ? r.text : '') : r);
export const failed = r => !!r && typeof r === 'object' && r.error === true;
// The formats that cannot put a picture in a tool's result (Chat Completions, and Responses as far as its documentation
// goes) send it in one user message after the round's results (design device-control 4.3): the result says so
// (resultText), and each picture comes after the words that say which call it is for (pictureParts, with the part
// shapes of the format: text(words), image(data URL)).
export const PICTURE_FOLLOWS = '(The screenshot follows in the next message.)';
export const pictureCaption = (img, id) => `Screenshot${img.of ? ` from “${img.of}”` : ''}, ${img.w}×${img.h}, for the call ${id}.`;
export const resultText = r => (!r || typeof r !== 'object' ? r : textOf(r) + (picturesOf(r).length ? '\n' + PICTURE_FOLLOWS : ''));
export const pictureParts = (calls, results, text, image) =>
  calls.flatMap((c, k) => picturesOf(results[k]).flatMap(i => [text(pictureCaption(i, c.id)), image(`data:${i.type};base64,${i.data}`)]));
// Every round sends the rounds before it again, so screenshots pile up. The chat formats keep the newest few and say of
// the older ones that they were left out (Chat Completions and Responses have no check on the history that a changed
// earlier part would break; Anthropic's has, and clears old results at Anthropic instead).
export const SHOTS_KEPT = 3;
export const SHOT_LEFT_OUT = '[An earlier screenshot, left out.]';
export function leaveOutOld(parts, asText) {
  parts.slice(0, Math.max(0, parts.length - SHOTS_KEPT)).forEach(p => { if (p.type !== asText.type) { for (const k of Object.keys(p)) delete p[k]; Object.assign(p, asText); } });
}
// What every call of Claude's computer toolset after a failed one in the same turn gets (design device-control 4.4: the
// calls of a turn run in order, and at the first failure the later ones are not run). The newest claude-api reference
// gives this rule with its exact words for the browser toolset only (shared/tool-use-concepts.md:437, "Not executed: an
// earlier action in this turn failed."); for the computer toolset it points to the live page, which the design read, so
// these are the design's words.
export const TOOLSET_LATER = 'Not executed: an earlier computer action in this turn failed.';
// Turns that alternate: two neighbouring messages of the same role become one, join(earlier, later) making it (a new
// object; the list it came from is not changed). A service wants the person and the model to take turns, and a reply
// that came to nothing (stopped or failed before its first word) is left out of what is sent: the questions around it
// then go as one turn of the person, the last question last. Nothing is written in place of what is missing.
export const joinTurns = (list, join) => list.reduce((out, m) => {
  const prev = out[out.length - 1];
  if (prev && prev.role === m.role) out[out.length - 1] = join(prev, m); else out.push(m);
  return out;
}, []);
// The note for this message: what Sleutel adds to the newest question and the user did not write (what the agents of a
// discussion said, the step of a work plan, the canvas, passages of the project's files). It starts with these words.
export const TURN_LEAD = 'Notes from Sleutel for this message (the user did not write these):';
// The note (ctx.turn) after the person's words in the newest question, in the form of the format: a part of its own
// (type: 'text' for Anthropic and chat completions, 'input_text' for Responses), or after a question that is one text, a
// blank line and the note. A new list; the one it came from is not changed. Without a note the list as it was.
export function withTurn(list, turn, type = 'text') {
  const at = list.map(m => m.role).lastIndexOf('user');
  if (!turn || at < 0) return list;
  const m = list[at], content = typeof m.content === 'string' ? `${m.content}\n\n${turn}` : [...m.content, { type, text: turn }];
  return list.map((x, k) => k === at ? { ...m, content } : x);
}
