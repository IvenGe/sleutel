// The screen of a paired device as the model uses it (design device-control 4.4, 1.6, 1.7): Claude's computer toolset
// and the neutral screen tool read as one set of actions, the screen calls of a round as one batch job for the device,
// and what each action says in its step and in a question. Pure: it is handed the calls, and touches nothing.
import { TOOLSET_LATER } from '../chat/formats/shared.js';

// The actions, by the names and inputs of the members of the toolset, and the kind of each as the device's terms know
// it (2.2): seeing the screen, using the mouse and keyboard, or nothing (a wait inside a batch).
export const ACTIONS = { screenshot: 'screen', zoom: 'screen', cursor_position: 'screen', left_click: 'input', right_click: 'input', middle_click: 'input',
  double_click: 'input', triple_click: 'input', left_click_drag: 'input', mouse_move: 'input', scroll: 'input', type: 'input', key: 'input', wait: 'none' };
// Android's text of the screen, a tool of its own (4.4).
const SCREEN_TEXT = 'screen_text';
// The members Sleutel turns off: a button or key held between two calls would stay held across a question or a stop.
const HELD = ['left_mouse_down', 'left_mouse_up', 'hold_key'];
// The toolset's one tools entry (claude-api shared/tool-use-concepts.md:425: no name, no display size; configs turns
// members off by name with { enabled: false }; all 17 members are on by default).
export const TOOLSET = { type: 'computer_toolset_20260801', configs: Object.fromEntries(HELD.map(m => [m, { enabled: false }])) };
export const REPEAT_MAX = 100, TYPE_MAX = 2000, SCROLL_MAX = 20, WAIT_MAX = 10;
// The server keeps the results of at most 100 steps of a batch (api/lib/paired.js resultFrom), so a longer run of screen
// calls goes as more batches.
export const BATCH_MAX = 100;
// What a call gets after an earlier one of its turn failed or was not allowed: the toolset's own words (the API wants
// exactly them), and the neutral tool's.
export const LATER = { toolset: TOOLSET_LATER, screen: 'Not done: an earlier action in this turn failed or was not allowed.' };

// The neutral tool, for every service that sees pictures but Claude models that take the toolset (4.4). name: the
// device as the model knows it.
export const screenTool = name => ({ name: 'screen',
  description: `See the screen of “${name}” (the user's own computer) and use its mouse and keyboard. Coordinates are pixels of the last screenshot, origin top left. Actions you ask for in one turn run in order; the user may be asked on the device first.`,
  parameters: { type: 'object', properties: {
    action: { type: 'string', enum: Object.keys(ACTIONS) },
    coordinate: { type: 'array', items: { type: 'integer' }, description: '[x, y]: where to click, move, scroll, or where a drag ends' },
    start_coordinate: { type: 'array', items: { type: 'integer' }, description: '[x, y] where a drag starts' },
    text: { type: 'string', description: 'type: the text; key: a key or keys joined with +, as ctrl+s or Return; clicks and scroll: modifiers held, as shift or ctrl+shift' },
    scroll_direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
    scroll_amount: { type: 'integer', description: '1 to 20' },
    repeat: { type: 'integer', description: 'key: how many times, 1 to 100' },
    region: { type: 'array', items: { type: 'integer' }, description: '[x0, y0, x1, y1]: the part to look at closer (zoom)' },
    duration: { type: 'number', description: 'wait: seconds, at most 10' } },
    required: ['action'] } });

// Whether a model takes the toolset entry: a Claude model the rule names (core/providers.js toolset) that this browser
// has not seen refuse it (known: the models it saw refuse it, as false by model id; the setting toolsetOk, which stays in
// this browser, core/sync-rules.js). Else null, and the model gets the screen tool.
export function toolsetFor(prov, model, provider, known = {}) {
  const takes = !!provider && provider.toolset instanceof RegExp && provider.toolset.test(String(model || ''));
  return takes && !(known && known[model] === false) ? TOOLSET : null;
}
// A request with the toolset that the service refused for the toolset: a 400 whose words name it (claude-api
// shared/error-codes.md:200-201, a tool type a model does not take: "'<model>' does not support tool types: <type>.").
// The reference has no row for the toolset itself, so any 400 that names it counts.
export const toolsetRefused = (status, message) => status === 400 && /computer_toolset_20260801/.test(String(message || ''));

export const isScreenCall = c => !!c && (!!c.toolset || c.name === 'screen' || c.name === SCREEN_TEXT);

const no = text => ({ error: 'Not done: ' + text });
const whole = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
// A point as [x, y] of whole pixels (Claude gives whole numbers; a fraction is rounded). undefined when it is none.
const pointOf = v => (Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n)) ? v.map(Math.round) : undefined);
const POINT = 'coordinate is [x, y], two whole numbers of pixels of the last screenshot.';
// The fields of each action, read from its input: what the action takes, checked, and nothing else.
const FIELDS = {
  screenshot: () => ({}), cursor_position: () => ({}),
  zoom: i => {
    const r = Array.isArray(i.region) && i.region.length === 4 && i.region.every(n => typeof n === 'number' && Number.isFinite(n)) ? i.region.map(Math.round) : null;
    return r && r[0] < r[2] && r[1] < r[3] ? { region: r } : no('zoom needs region: [x0, y0, x1, y1], the corners of the part to look at, left top first.');
  },
  click: i => {
    const out = {};
    if (i.coordinate !== undefined) { const p = pointOf(i.coordinate); if (!p) return no(POINT); out.coordinate = p; }
    if (typeof i.text === 'string' && i.text) out.text = i.text;
    return out;
  },
  left_click_drag: i => {
    const from = pointOf(i.start_coordinate), to = pointOf(i.coordinate);
    if (!from) return no('left_click_drag needs start_coordinate: [x, y] where the drag starts.');
    if (!to) return no(POINT);
    return { start_coordinate: from, coordinate: to, ...(typeof i.text === 'string' && i.text ? { text: i.text } : {}) };
  },
  mouse_move: i => { const p = pointOf(i.coordinate); return p ? { coordinate: p } : no('mouse_move needs coordinate: [x, y] where the pointer goes.'); },
  scroll: i => {
    if (!['up', 'down', 'left', 'right'].includes(i.scroll_direction)) return no('scroll_direction is up, down, left or right.');
    const out = { scroll_direction: i.scroll_direction };
    if (i.scroll_amount !== undefined) { if (!whole(i.scroll_amount, 1, SCROLL_MAX)) return no(`scroll_amount is a whole number from 1 to ${SCROLL_MAX}.`); out.scroll_amount = i.scroll_amount; }
    if (i.coordinate !== undefined) { const p = pointOf(i.coordinate); if (!p) return no(POINT); out.coordinate = p; }
    if (typeof i.text === 'string' && i.text) out.text = i.text;
    return out;
  },
  type: i => {
    if (typeof i.text !== 'string' || !i.text) return no('type needs text: what to type.');
    return [...i.text].length > TYPE_MAX ? no('one type action types at most 2,000 characters. Split the text over several actions.') : { text: i.text };
  },
  key: i => {
    if (typeof i.text !== 'string' || !i.text.trim()) return no('key needs text: a key or keys joined with +, as ctrl+s or Return.');
    if (i.repeat === undefined) return { text: i.text };
    if (Number.isInteger(i.repeat) && i.repeat > REPEAT_MAX) return no(`a key can be repeated at most ${REPEAT_MAX} times in one action.`);
    return whole(i.repeat, 1, REPEAT_MAX) ? { text: i.text, repeat: i.repeat } : no(`repeat is a whole number from 1 to ${REPEAT_MAX}.`);
  },
  wait: i => {
    if (!(typeof i.duration === 'number' && Number.isFinite(i.duration) && i.duration > 0)) return no(`wait needs duration: seconds, more than 0 and at most ${WAIT_MAX}.`);
    return i.duration > WAIT_MAX ? no(`a wait lasts at most ${WAIT_MAX} seconds.`) : { duration: i.duration };
  },
};
for (const c of ['left_click', 'right_click', 'middle_click', 'double_click', 'triple_click']) FIELDS[c] = FIELDS.click;

// One call as the action it asks for: { action, kind, ...its inputs } in the toolset's names, { error } with the text
// the model gets for a call the page refuses, or null for a call that is no screen call. A member's name is its action
// (call.toolset, from its block's toolset_name); the screen tool names it in input.action.
export function normalize(call) {
  if (!isScreenCall(call)) return null;
  const input = call.input && typeof call.input === 'object' ? call.input : {};
  if (call.name === SCREEN_TEXT && !call.toolset) return { action: SCREEN_TEXT, kind: 'screen' };
  const action = call.toolset ? String(call.name || '') : String(input.action ?? '');
  if (HELD.includes(action)) return no('Sleutel does not hold a button or a key between actions. Use left_click_drag to drag, and keys joined with + (ctrl+s) for a combination.');
  if (!Object.hasOwn(ACTIONS, action)) return no(`the screen tool has no action “${action}”.`);
  const fields = FIELDS[action](input);
  return fields.error ? fields : { action, kind: ACTIONS[action], ...fields };
}

// The calls of a round in batches: consecutive screen calls are one batch, which the device asks one question for and
// runs in order (2.3); any other call (a run_command) splits it and runs alone, as calls always have. Indexes into calls.
// Consecutive calls of device_files are one batch too (files: the files of one job, asked once on the device, at most 20:
// paired/files.js FILES_MAX), as PROTOCOL.md (Files) lets a job hold several.
const isFilesCall = c => !!c && !c.toolset && c.name === 'device_files';
export function batchesOf(calls) {
  const out = [];
  calls.forEach((c, i) => {
    const last = out[out.length - 1];
    if (isScreenCall(c) && last && last.screen && last.calls.length < BATCH_MAX) last.calls.push(i);
    else if (isFilesCall(c) && last && last.files && last.calls.length < 20) last.calls.push(i);
    else out.push(isFilesCall(c) ? { screen: false, files: true, calls: [i] } : { screen: isScreenCall(c), calls: [i] });
  });
  return out;
}
// The job of a batch (clients/protocol/PROTOCOL.md, act.do): a screenshot alone is the protocol's own screenshot job,
// which makes a new space; else a batch of its steps, in the pixels of the last screenshot (space: [w, h]) when the page
// has one. A step names its action in do, as the server's activity log reads it (api/lib/audit.js ENTRIES.paired, pinned
// in api/test/unit/paired.test.js), by the toolset's name of it, with its inputs; its kind stays here, as the device
// decides each step's kind itself.
export function jobOf(steps, space) {
  if (steps.length === 1 && steps[0].action === 'screenshot') return { do: 'screenshot' };
  return { do: 'batch', ...(space ? { space: [space[0], space[1]] } : {}), steps: steps.map(({ kind, action, ...step }) => ({ do: action, ...step })) };
}

// Whether a step points outside the last screenshot (space: [w, h]), in whose pixels its coordinates are (4.4): the text
// the model gets, or ''. A point is a pixel (0 to w - 1); a zoom's region runs up to the edge. Without a space the device
// decides, as it keeps its own last screenshot; only what is off every screen is refused here.
export function outside(step, space) {
  const [w, h] = Array.isArray(space) ? space : [Infinity, Infinity];
  const said = ([x, y]) => `Not done: ${x}, ${y} is outside ${Array.isArray(space) ? `the last screenshot (${w}×${h})` : 'the screen'}.`;
  for (const p of [step.start_coordinate, step.coordinate].filter(Boolean)) if (p[0] < 0 || p[1] < 0 || p[0] >= w || p[1] >= h) return said(p);
  if (step.region) for (const p of [step.region.slice(0, 2), step.region.slice(2)]) if (p[0] < 0 || p[1] < 0 || p[0] > w || p[1] > h) return said(p);
  return '';
}

// What an action says (1.6, 1.7): label and sub, the step and the line under it, which the chat keeps; ask, the line of
// a question about it. Typed text is in the question in full (it is the person's own device), and in the step only as
// how many characters it was (code points, as the device's question counts them). app: the app the device named for the
// step, once it has.
const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const at = p => `${p[0]}, ${p[1]}`;
const CLICKS = { left_click: ['Clicked', 'Click'], right_click: ['Right-clicked', 'Right-click'], middle_click: ['Middle-clicked', 'Middle-click'],
  double_click: ['Double-clicked', 'Double-click'], triple_click: ['Triple-clicked', 'Triple-click'] };
export function describe(step, { name = 'the device', app = '' } = {}) {
  const on = `on “${name}”`, inApp = app ? ` in ${app}` : '', atApp = app ? `, in ${app}` : '';
  const said = (label, sub, ask) => ({ label, sub, ask });
  const held = step.text ? ` with ${step.text}` : '';
  switch (step.action) {
    case 'screenshot': return said(`Looked at the screen of “${name}”`, '', 'Take a screenshot');
    case 'zoom': return said(`Zoomed in on the screen of “${name}”`, `on ${at(step.region)} to ${at(step.region.slice(2))}`, `Look closer at ${at(step.region)} to ${at(step.region.slice(2))}`);
    case 'cursor_position': return said(`Looked where the pointer is ${on}`, '', 'Say where the pointer is');
    case 'screen_text': return said(`Read the screen of “${name}”`, '', 'Read the text and buttons of the screen');
    case 'left_click_drag': return said(`Dragged ${on}`, `from ${at(step.start_coordinate)} to ${at(step.coordinate)}${held}${inApp}`, `Drag from ${at(step.start_coordinate)} to ${at(step.coordinate)}${held}${atApp}`);
    case 'mouse_move': return said(`Moved the mouse ${on}`, `to ${at(step.coordinate)}${inApp}`, `Move the mouse to ${at(step.coordinate)}${atApp}`);
    case 'scroll': {
      const how = `${step.scroll_direction}${step.scroll_amount ? ' ' + step.scroll_amount : ''}${step.coordinate ? ' at ' + at(step.coordinate) : ''}${held}`;
      return said(`Scrolled ${on}`, how + inApp, `Scroll ${how}${atApp}`);
    }
    case 'type': {
      const n = count([...step.text].length, 'character'), into = app ? ` into ${app}` : '';
      return said(`Typed ${on}`, n + into, `Type ${n}${into}: ${step.text}`);
    }
    case 'key': {
      const times = step.repeat > 1 ? ` ${step.repeat} times` : '';
      return said(`Pressed keys ${on}`, `${step.text}${times ? ',' + times : ''}${inApp}`, `Press ${step.text}${times}${inApp}`);
    }
    case 'wait': return said(`Waited ${on}`, count(step.duration, 'second'), `Wait ${count(step.duration, 'second')}`);
  }
  const [did, does] = CLICKS[step.action] || ['Clicked', 'Click'];
  const where = step.coordinate ? `at ${at(step.coordinate)}${held}` : `where the pointer is${held}`;
  return said(`${did} ${on}`, where + inApp, `${does} ${where}${atApp}`);
}

// Whether a device, as it last reported (paired/api.js), shows its screen to Sleutel: it can see the screen or use the
// mouse and keyboard, and its terms do not have both off (design 1.4; core/computers.js screenOf). The report is a
// description only: the device decides each job itself. A client that says what it can do (report.can) and names
// neither (the Linux client of P4, commands only) shows none.
export function showsScreen(d) {
  const r = d && d.report;
  if (!r || typeof r !== 'object' || !r.terms || typeof r.terms !== 'object') return false;
  if (Array.isArray(r.can) && !r.can.some(k => k === 'screen' || k === 'input')) return false;
  return ['screen', 'input'].some(k => ['ask', 'allow'].includes(r.terms[k]));
}

// Old screenshots at Anthropic (design 4.3): every round sends the rounds before it again, so a reply with the screen
// clears old tool results at the service, which keeps the history the page sends as it was: an earlier tool_result
// trimmed on this side breaks the check of preserved thinking, and the reference names this clearing as the way to do it
// (claude-api shared/preserved-thinking-migration/causes.md:47; shared/cost-optimization.md:138).
// The newest reference keeps the beta and the edit as the design read them (shared/tool-use-concepts.md:447-451:
// context-management-2025-06-27, clear_tool_uses_20250919, exclude_tools; the trigger, keep and clear_at_least as
// csharp/claude-api/README.md:33 has them). Clearing rewrites the cached beginning of the request (cost-optimization.md
// :138: set the trigger high, clear in a few large batches), so it starts at 40,000 tokens (about 20 screenshots and the
// toolset) and clears 6,000 at the least. Opus 5.6 and Sonnet 5.6 are not warned before results are cleared
// (tool-use-concepts.md:451), so what commands print, and the text of a screen, stay: exclude lists those of the tools of
// the reply.
export function clearingFor(exclude) {
  return { edits: [{ type: 'clear_tool_uses_20250919', trigger: { type: 'input_tokens', value: 40000 }, keep: { type: 'tool_uses', value: 8 },
    clear_at_least: { type: 'input_tokens', value: 6000 }, exclude_tools: exclude.slice() }] };
}
// A request whose clearing the service refused (a model or a road without the beta, as the site's Claude route that
// passes only the betas it knows, api/lib/claude-route.js): a 400 whose words name it. The reference gives no words for
// that, so any 400 that names the setting, its edit or its beta counts; the reply is then sent again without it.
export const clearingRefused = (status, message) => status === 400 && /context[_ -]management|clear_tool_uses|exclude_tools/i.test(String(message || ''));
// Cleared screenshots still count toward a request's limits, so a reply takes at most 50; without the clearing, 25.
export const SHOTS_MAX = 50, SHOTS_UNCLEARED = 25;
export const capText = n => `Not done: this reply has taken ${n} screenshots, the most one reply may take. Finish with what you have, or ask the user to go on in a new message.`;
// The pictures of one reply together, as base64, at most 20 MB: every round sends those of the rounds before it again
// (Claude's format keeps them all, chat/formats/anthropic.js), and a request over the service's size is refused whole
// (claude-api shared/error-codes.md:15 and 102-108, 413 request_too_large; the reference names a size, 32 MB, only for
// Managed Agents, shared/managed-agents-core.md:173). 20 MB leaves room for the chat, its files and the tools.
export const PICTURES_MAX = 20e6;
const MB = `${PICTURES_MAX / 1e6} MB`, GO_ON = 'Finish with what you have, or ask the user to go on in a new message.';
// A screenshot asked for once they are reached (the page refuses it before the device sees it), and one that would take
// them past it (the device took it; it is not sent, and the other actions of its turn keep what they came to).
export const fullText = `Not done: the screenshots of this reply have reached ${MB}, the most one reply sends. ${GO_ON}`;
export const pastText = name => `Not sent: this screenshot from “${name}” would take the screenshots of this reply past ${MB}, the most one reply sends. ${GO_ON}`;
