// The run_command tool: what the model is told about the computer, asking the person first when they want that,
// running the command, and showing what came out.
import { I } from '../core/icons.js';
import { $, el, isSmall, uid } from '../core/dom.js';
import { app } from '../core/app.js';
import { on } from '../core/events.js';
import { S } from '../core/settings.js';
import { sentenceOf, SIGNED_OUT_ELSEWHERE } from '../core/server.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { pbtn } from '../ui/panel.js';
import { commandAsShown, hardToSee, uiOf } from '../ui/steps.js';
import { renderList } from '../ui/sidebar.js';
import { openSettingsAt } from '../ui/settings-pages.js';
import { openEditor } from '../ui/editor.js';
import { heldStep, maskCount, maskOn, maskState, maskText, NO_NAMES, readForNames, unmaskText } from '../features/mask.js';
import { bytesToB64, fileSig, runFiles } from '../features/python.js';
import { notifyWaiting } from '../features/notify.js';
import { carriesOut, envKey, factsOf, kindOf, offerOf, pinOf, reachesMore, screenOf, seenBefore, UNNAMED, usedIn } from '../core/computers.js';
import { goesTo, PROVIDERS } from '../core/providers.js';
import { allSecrets, chatComputers, cleanHost, envById, envName, envNet, envPkgs, envsChanged, hideSecrets, HOST_RULE, NET_TEXT, runEnv, secretNames } from './envs.js';
import { namesFor, RUN_TOOL } from './hint.js';
import { offerText, SCREEN_TOOLS } from '../paired/hint.js';
import { deviceById, deviceName, deviceState, ensureDevices, isDeviceKey } from '../paired/registry.js';
import { actOnDevice, downloadFromDevice, HOLD_WORDS, looksEncoded, outputOf, refusalOf, screenOutcomes, SHOT_WORDS, tainted } from '../paired/run.js';
import { ACT_MAX, describeItem, FILES_TOOL, fileOutcome, filesJob, filesOn, filesTool, foldersOf, itemOf, jobsOf, keepOut, nameOf, notDownloaded, outOf, sizeText, tooLargeText } from '../paired/files.js';
import { batchesOf, capText, clearingFor, clearingRefused, describe, fullText, isScreenCall, jobOf, LATER, normalize, outside, pastText, PICTURES_MAX, screenTool, SHOTS_MAX,
  SHOTS_UNCLEARED, showsScreen, TOOLSET, toolsetFor, toolsetRefused } from '../paired/actions.js';
import { saveSettings } from '../core/save.js';
import { secretIn } from '../core/passwords.js';
import { pictureFits, seesPictures, smallerPicture } from '../chat/vision.js';
import { deviceRiskOf } from '../paired/risk.js';
import { atText, KEPT, untilText } from '../paired/words.js';
import { lostWhy, sbxCall, sbxDown, sbxFailure, sbxHas, sbxInfo, sbxLoad, sbxNew, sbxWords } from './api.js';
import { riskOf } from './risk.js';
import { ALLOW_MAX, allowing, DAY, heldIn, keptAs, keptFor, lastsUntilRemoved, prefixRefusal, proposedPrefix, startsWithPrefix, warnText } from './allow.js';
import { placeLine, replacedLine } from './words.js';
export { FIT, fitRequest, mergeSaid, noteOf } from './fit.js';            // send.js makes a message that is too large fit with it

export const SANDBOX_MAX_ROUNDS = 30;
// A reply that offers the screen of a paired device takes more rounds (design device-control 4.3): a look, a click, a
// look again, each a round of its own.
export const SCREEN_MAX_ROUNDS = 80;
// What the model is told (sandbox/hint.js), from what this page knows: the environments of the computers, what the
// server offers, the sandbox secrets of each environment and the privacy mask.
export { RUN_TOOL } from './hint.js';
/* ---- what a reply is offered ---- */
// The environment of a computer (core/computers.js envKey): null for Default, and null too when it was deleted.
const envOfKey = k => kindOf(k) === 'device' ? null : envKey(k) ? envById(envKey(k)) : null;
const isDevice = isDeviceKey;
// A paired device can be offered while this account lists it (or the list has not come yet: its run asks again).
const deviceCan = k => ['paired', 'unknown'].includes(deviceState(k));
// A computer the chat used before, by the name of its environment, or by the name its steps kept when that is gone. A
// paired device by its name as listed.
function usedName(chat, k) {
  const e = envOfKey(k);
  if (isDevice(k) && deviceName(k)) return deviceName(k);
  if (e || (!envKey(k) && !isDevice(k))) return envName(e);
  const st = (chat.messages || []).flatMap(m => (m && m.steps) || []).filter(x => x && x.t === 'cmd' && x.computer === k && x.computerName).pop();
  return st ? st.computerName : '';
}
// What a reply may run commands on, decided once when it starts (the request formats send the tools once per reply): of
// the computers switched on for the chat (sandbox/envs.js chatComputers), those whose environment exists, at most as
// many as the server lets one person have (core/computers.js offerOf); the main one, where a command without a computer
// runs, last. null: no computer is switched on, and the reply gets no tool. Gives { keys, main, tool, hint, names,
// shown, envs, several, multi }: names as the model knows them (masked under the privacy mask when masking), shown as
// the person does, envs as they are now (for a computer whose environment goes during the reply), several: two or more
// are offered, multi: the steps and the reply say which computer, as more than one is in play (several, or the chat
// ran commands on another computer before).
// A paired device among them (core/computers.js kindOf) is offered while this account lists it, at most 3 in one
// message, and is told of as the user's own (paired/hint.js); its facts are what it last reported.
// While the server has no sandbox, or its sandbox does not answer (down: sandbox/api.js sbxDown, unless sandboxOffer
// knows better), no sandbox is offered: the model would only try commands that cannot run. offerOf keeps Default and
// falls back to the last computer whatever it is told, so they are left out after it; a paired device still works.
// The screen of a reply (design device-control 1.4, 4.4, 4.5): of its computers, the one device whose screen and mouse it
// offers (core/computers.js screenOf: the main computer when it is a device that shows its screen, else the last one
// switched on that does), when the model of the reply sees pictures (chat/vision.js); screens: every device of the reply
// that shows its screen (the others of them are commands only); toolset: Claude's computer toolset entry for a model that
// takes it (paired/actions.js toolsetFor, less the models this browser saw refuse it), else null and the screen tool.
// model: the model of the reply, as an id; for a catalog service the page's entry of it says whether it sees pictures.
export function screenPlan(keys, prov, model) {
  const entry = ((S.models && S.models[prov]) || []).find(m => m && m.id === model) || model;
  const sees = seesPictures(prov, entry, PROVIDERS[prov]);
  const shows = k => isDevice(k) && deviceState(k) === 'paired' && showsScreen(deviceById(k));
  const screens = (keys || []).filter(shows), key = sees ? screenOf(keys, k => (isDevice(k) ? { net: 'device', screen: shows(k) } : null)) : null;
  return { key, sees, screens, model, toolset: key ? toolsetFor(prov, model, PROVIDERS[prov], S.toolsetOk) : null };
}
// The models whose clearing of old tool results the service refused while this page is open (offer.refusedBy): a reply
// with a screen asks them without it at once, so that no reply pays a refused request again, which also counts against
// the limit per minute of the site's Claude key. In memory only: the road to Claude can pass the clearing after a reload
// (a site whose route passes its beta, the person's own key; api/lib/claude-route.js BETAS), and the next page asks again.
const CLEARING_REFUSED = new Set();
function offerNow(chat, prov, masking, down = sbxDown, model) {
  const most = sbxInfo && sbxInfo.limits && sbxInfo.limits.perUser;
  let keys = offerOf(chatComputers(chat), k => isDevice(k) ? deviceCan(k) : !!envOfKey(k), Number.isFinite(most) ? most : undefined);
  if (down) keys = keys.filter(isDevice);
  if (!keys.length) return null;
  const envs = keys.map(envOfKey), raw = keys.map((k, i) => isDevice(k) ? usedName(chat, k) || 'device' : envName(envs[i])), used = chat ? usedIn(chat) : [];
  const earlier = used.filter(k => !keys.includes(k)).map(k => usedName(chat, k)).filter(Boolean);
  const p = prov === undefined ? S.provider : prov, plan = screenPlan(keys, p, model === undefined ? (p === S.provider ? S.model : '') : model);
  // A device that shows its screen says whether its screen is the one of this reply (paired/hint.js).
  const screenOfKey = k => plan.screens.includes(k) ? { screen: k === plan.key ? 'this' : plan.sees ? 'other' : 'blind' } : {};
  const list = keys.map((k, i) => isDevice(k) ? { name: raw[i], device: deviceById(k) || { id: k, os: '', report: null, unpaired: deviceState(k) === 'unpaired' }, ...screenOfKey(k) }
    : { e: envs[i], name: raw[i], net: envNet(envs[i]), keys: secretNames(envs[i], sbxNew()) });
  const { names, tool, hint } = offerText(list,
    { info: sbxNew() ? sbxInfo : null, has: sbxHas, masked: maskOn(chat, p), earlier, mask: masking ? t => maskText(chat, t) : null, until: untilText, toolset: !!plan.toolset });
  // The screen tool names the device as the model knows it (masked under the privacy mask, as in the text). Claude's
  // toolset names none: it is one entry for the one screen of the reply. cap: the screenshots the reply may take
  // (lowered by chat/send.js when the service refuses to clear old ones). clear: the reply asks to clear old tool results,
  // unless the service refused that for its model earlier while this page is open (CLEARING_REFUSED).
  const clear = !!plan.key && !CLEARING_REFUSED.has(plan.model);
  const screen = plan.key ? { key: plan.key, name: names[keys.indexOf(plan.key)], toolset: !!plan.toolset, cap: clear ? SHOTS_MAX : SHOTS_UNCLEARED, clear } : null;
  // The files of the devices that allow Files and chose folders (design device-control P11): one device_files tool for
  // all of them, named as the model knows them (masked under the privacy mask, as in the text and the enum of commands).
  const files = keys.flatMap((k, i) => isDevice(k) && deviceState(k) === 'paired' && filesOn(deviceById(k)) ? [{ key: k, name: names[i], device: deviceById(k) }] : []);
  const filesT = files.length ? filesTool(files) : null;
  if (filesT && masking) filesT.description = maskText(chat, filesT.description);
  const offer = { keys, main: keys[keys.length - 1], tool, tools: [tool, ...(screen ? [plan.toolset || screenTool(screen.name)] : []), ...(filesT ? [filesT] : [])], hint, names, shown: namesFor(raw), envs,
    several: keys.length > 1, multi: keys.length > 1 || earlier.length > 0, devices: keys.filter(isDevice), screen, files: files.map(f => f.key) };
  // A model that refused the toolset (chat/send.js, paired/actions.js toolsetRefused) gets the screen tool in its place for
  // the rest of the reply, and the text says the tool it has.
  offer.withoutToolset = () => {
    if (!screen || !screen.toolset) return false;
    screen.toolset = false;
    offer.tools = offer.tools.map(t => t === TOOLSET ? screenTool(screen.name) : t);
    offer.hint = offer.hint.split(SCREEN_TOOLS.toolset).join(SCREEN_TOOLS.screen);
    return true;
  };
  // Clearing old tool results at the service, for a reply with a screen (design 4.3; paired/actions.js clearingFor): the
  // tools whose results stay are the commands of the reply (and the text of a screen, once a device offers it).
  offer.clearing = () => screen && screen.clear ? clearingFor(offer.tools.map(t => t.name).filter(n => ['run_command', 'screen_text', 'device_files'].includes(n))) : null;
  // A first request of the reply that the service refused for what the screen added (chat/send.js sends it again then):
  // the toolset, which this browser then remembers for that model (S.toolsetOk, a setting that stays in this browser,
  // core/sync-rules.js) and replaces with the screen tool (hint: the text before and after, for the instructions); or the
  // clearing, without which the reply takes at most 25 screenshots. Else null: the refusal stands.
  offer.refusedBy = (status, message, model) => {
    if (screen && screen.toolset && toolsetRefused(status, message)) {
      S.toolsetOk = { ...(S.toolsetOk && typeof S.toolsetOk === 'object' ? S.toolsetOk : {}), [model]: false }; saveSettings();
      const before = offer.hint; offer.withoutToolset();
      return { hint: [before, offer.hint] };
    }
    if (screen && screen.clear && clearingRefused(status, message)) { CLEARING_REFUSED.add(model); screen.clear = false; screen.cap = SHOTS_UNCLEARED; return { clearing: true }; }
    return null;
  };
  return offer;
}
// Whether the attached files of a chat are on a computer of its next reply: they go to its sandboxes (/workspace/data),
// never to a paired device (design device-control 4.2), so with only devices switched on they are on none
// (chat/send.js tells sandbox/fit.js so, which then sends a file that is too large in part, and says it is nowhere else).
// A server that last said it has no sandbox has none for them either: the reply that asks it again a minute later
// (sandbox/api.js sandboxReady) is fitted before that answer comes, and gets no command when it is the same.
// With the offer of the reply (sandboxOffer, asked before its files are fitted) the files go where it says: to a sandbox
// it has, also one that is back after the server said it had none; to none when it offers devices only, or nothing.
export const filesGoTo = (chat, offer) => offer !== undefined ? !!offer && offer.keys.some(k => !isDevice(k))
  : sbxDown !== 'none' && chatComputers(chat).some(k => !isDevice(k));
// The paired devices whose output (or screen) the replies before reply msg read (core/computers.js seenBefore), by their
// names: what they gave is in the chat, also once they are switched off, so a reply after them sends no web search and
// no connectors either (chat/send.js; design device-control 2.6 counts what the chat has read).
export const devicesRead = (chat, msg) => chat ? seenBefore(chat, msg).filter(isDevice).map(k => usedName(chat, k) || 'device') : [];
// prov: the service the hint goes to; left out, the one chosen for the chats (S.provider), as for the privacy mask.
// Without prov (chat/send.js does not pass it for what the local model reads for names) the chat's chosen model
// counts: a chat answered by the local model on this device runs its commands with the real values, and is not told
// otherwise. The text is as the person wrote it (the names unmasked); sandboxOffer gives it as it goes out.
export function sandboxHint(chat, prov) { const o = offerNow(chat, prov, false); return o ? o.hint : ''; }
// The offer of a reply that is about to start (chat/send.js): the hint names what the server offers, so this waits for
// that the first time, but never long. Under the privacy mask the names in the tool and the text are masked alike.
// A chat with a paired device waits for the list of devices the same way, asked anew once per reply: Ask in Sleutel too,
// and how a device stands, may have been changed in another browser since this page last listed them. A sandbox that did
// not answer last time (sbxDown) is asked anew the same way, so that one that is back is offered at once. Only an answer
// that fails again leaves it out: one slower than the wait says nothing new, and a sandbox that did not answer once is
// offered as before (a command that cannot run then says why). A server that said it has no sandbox at all is believed
// until it says otherwise.
export async function sandboxOffer(chat, prov, model) {
  const devices = chatComputers(chat).some(isDevice) ? Promise.race([ensureDevices({ fresh: true }), new Promise(r => setTimeout(r, 2500))]) : null;
  let down = '';
  if (sbxInfo && !sbxDown) sbxLoad();
  else {
    const answered = await Promise.race([sbxLoad(!!sbxDown).then(() => true), new Promise(r => setTimeout(() => r(false), 2500))]);
    down = answered || sbxDown === 'none' ? sbxDown : '';
  }
  if (devices) await devices;
  return offerNow(chat, prov, maskOn(chat, prov), down, model);
}
// The computer a call names (input.computer), as a key of the offer: without one, the main one. A name is looked up as
// it was sent, then with the private values of the mask put back, then without case; one that names no computer of
// the offer (or more than one) gives null, and the command is refused: it never runs elsewhere by a guess.
function computerFor(chat, offer, asked) {
  if (asked == null || asked === '') return offer.main;
  const s = String(asked), real = t => unmaskText(chat, t), low = t => t.toLowerCase();
  const exact = offer.names.indexOf(s);
  if (exact >= 0) return offer.keys[exact];
  for (const same of [(n, x) => real(n) === real(x), (n, x) => low(real(n)) === low(real(x)) || low(n) === low(x)]) {
    const hits = offer.names.flatMap((n, i) => same(n, s) ? [i] : []);
    if (hits.length) return hits.length === 1 ? offer.keys[hits[0]] : null;
  }
  return null;
}
// Each reply's computers for which the person chose Run all: the rest of that reply runs there without asking. Run all
// under a command covers the commands of that computer, as its title says; under the actions of a screen (screenAskEl)
// it covers the commands and the actions, as its title says, kept as the key with ACTS after it.
const sbxAllow = new WeakMap(), ACTS = '\u0000screen';
const allowed = (msg, key) => !!(sbxAllow.get(msg) && sbxAllow.get(msg).has(key));
const allow = (msg, key) => { if (!sbxAllow.has(msg)) sbxAllow.set(msg, new Set()); sbxAllow.get(msg).add(key); };
// The questions that wait, per chat: the chat is marked in the list at the side (app.waiting) until its last one is
// answered, as two computers can each wait for an OK at once.
const WAITS = new Map();
const waitOn = id => { WAITS.set(id, (WAITS.get(id) || 0) + 1); app.waiting.add(id); };
const waitOff = id => { const n = (WAITS.get(id) || 1) - 1; if (n > 0) WAITS.set(id, n); else { WAITS.delete(id); app.waiting.delete(id); } };
// Where a command runs, in the words of the environment list: its name, what it may reach, and whether the workspace
// is shared. Those decide what a command can do, so the question says them.
const runsIn = e => `Runs in “${envName(e)}”: ${NET_TEXT[envNet(e)]} · `
  + (e && e.scope === 'shared' ? 'one workspace for all chats.' : 'a sandbox for this chat.');
// The environment a question is about, as the settings hold it now: they come back from the server as objects of their
// own after every change that went up, so the object kept with the step is found again by its id.
const envNow = e => e && (envById(e.id) || e);
// An environment deleted while its question waits is not made again for this command: the line says so, and Run refuses.
const whereNow = e => e && !envById(e.id) ? `“${envName(e)}” was deleted, so this command cannot run there.` : runsIn(envNow(e));
// The question under a command that waits. Its line names the environment the command was asked for, which sandboxTool
// keeps with the step in memory (uiOf(st).env, never stored): Run sends the command there, also when another one is
// picked for the chat while the question waits. What that environment reaches can still change meanwhile (Settings turns
// the internet of the default sandbox on, an environment is edited), so an answer reads the line again first: when it
// no longer says what Run would do, it says it anew, and the person answers again.
// A question is a group named by its first line (why it asks), so that a screen reader says what its buttons are about.
// The id of that line is made once per step (uiOf(st).askId): the question is drawn anew for news from the server and
// from Settings, and every drawing has the same.
export function sandboxAskEl(st) {
  if (uiOf(st).hold) return holdEl(st);
  if (st.t === 'screen' || st.t === 'files') return screenAskEl(st);
  const u = uiOf(st), w = el('div', u.device ? 'cmd-ask cmd-device' : 'cmd-ask'), why = el('span');
  if (!u.askId) u.askId = 'ask-' + uid();
  why.id = u.askId; w.setAttribute('role', 'group'); w.setAttribute('aria-labelledby', why.id);
  why.textContent = st.ask === true ? 'Sleutel asks before it runs a command.' : `Sleutel asks first, because this command ${st.ask}.`;
  w.appendChild(why);
  const where = u.where = 'env' in u ? w.appendChild(el('p', 'sbx-context')) : null, now = () => whereNow(u.env);
  if (where) where.textContent = now();
  // A command of more lines than its box shows says how many it has: a harmful line far down is not taken for its end.
  const { count, first, more } = linesOf(commandAsShown(st.command)), many = count > 1 ? w.appendChild(el('p', 'sbx-context')) : null;
  if (many) many.textContent = `The command has ${count} lines. Scroll it to read them all.`;
  // Characters that cannot be seen, or that turn the text after them around, are shown as ⟦U+…⟧ (ui/steps.js): the
  // question says what those marks are, in the words of the device clients (clients/protocol/PROTOCOL.md, Showing).
  const hard = hardToSee(st.command), hidden = hard ? w.appendChild(el('p', 'sbx-context')) : null;
  if (hidden) hidden.textContent = `The command holds ${hard} character${hard === 1 ? '' : 's'} that ${hard === 1 ? 'is' : 'are'} hard to see; ${hard === 1 ? 'it is' : 'they are'} shown as ⟦U+…⟧.`;
  // The question shows the command with the real values, and Run sends it with the placeholders (commandOf): the person
  // approves what runs, so the question says so (a curl to a website gets the placeholder, not the address shown).
  const masked = u.placeholders ? w.appendChild(el('p', 'sbx-context')) : null;
  if (masked) masked.textContent = 'It runs with placeholders for private values (privacy mask), not with the real values shown here.';
  const go = v => () => {
    if (!u.answer) return;
    if (where && v !== 'skip' && where.textContent !== now()) { where.textContent = now(); toast('Where this command runs has changed. Check it, then choose again.'); return; }
    // Two computers can each ask at once: as this question goes, the focus goes on to the Run of one that still waits,
    // not to the top of the page. Its step is unchanged, so the thread drawn anew keeps that question as it is. When none
    // waits, the focus goes to the message box on a computer (as after Allow and run: runAllowed), where the next question
    // of the reply takes it back (parkFocus), and on a phone nowhere, so that its keyboard stays down.
    const had = w.contains(document.activeElement), next = had ? [...document.querySelectorAll('#thread .cmd-ask')].find(q => q !== w) : null;
    u.answer(v);
    if (next) next.querySelector('button').focus({ preventScroll: true });
    else if (had && !isSmall()) parkFocus();
  };
  // Settings › Computer at the choice of when to ask (#sbxApprove of sandbox/settings.js, named here by its id: that
  // module imports this one). Settings draws the thread again while it is open (it fetches what changed on the server),
  // so this button is gone when Settings closes: the question drawn last says what Settings changed and takes the focus
  // back itself, as long as it still waits.
  // For a paired device that is its Ask in Sleutel too, in its row of Paired devices (paired/settings.js, the row's ⋯).
  const how = u.how = pbtn('When to ask…', () => {
    openSettingsAt(u.device ? 'pairedOpts-' + u.device : 'sbxApprove');
    $('settings').addEventListener('close', () => {
      if (!u.answer) return;
      if (u.where) u.where.textContent = whereNow(u.env);
      if (u.how.isConnected && !document.querySelector('dialog[open]')) u.how.focus();
    }, { once: true });
  }, 'btn-link');
  // With several computers in the reply, Run all is for the computer of this command only.
  const all = u.allOn ? pbtn(`Run all on “${u.allOn}”`, go('all')) : pbtn('Run all in this reply', go('all'));
  if (u.allOn) all.title = `Runs the further commands of this reply on “${u.allOn}” without asking`;
  const skip = skipWithNote(u, go('skip'));
  w.append(pbtn('Run', go('run'), 'btn btn-primary'), pbtn('Skip', skip), skipNoteEl(u, skip), all, ...(u.lasting ? [lastingEl(st, u)] : []), how);
  keepFocus(w, u);
  firstDrawn(u, [why, where, masked, many, hidden].filter(Boolean).map(x => x.textContent).concat(first ? `The command: ${first}${more ? ' …' : ''}` : []).join(' '));
  return w;
}
// Skip and say why… after Skip (IMPROVE1 note 6): a click puts a field in its place for why the person skips the command,
// or what to do instead, which goes to the model with the skip (skipAnswer). What is typed waits on the page's object of
// the step (u.noteDraft, then u.note: never in S), so that a drawing anew keeps it, also with the focus (keepFocus).
// Enter or the field's Skip skips with it (skip: skipWithNote); Escape, in the field or on its Skip, puts the link back,
// with the focus; an empty note skips as Skip does.
function skipNoteEl(u, skip) {
  const link = () => pbtn('Skip and say why…', e => {
    u.noteDraft = '';
    const f = field();
    e.currentTarget.replaceWith(f);
    f.querySelector('input').focus();
  }, 'btn-link');
  const field = () => {
    const w = el('span', 'skip-why'), inp = u.noteField = el('input', 'input');
    Object.assign(inp, { type: 'text', maxLength: 300, autocomplete: 'off', placeholder: 'What should Sleutel do instead?', value: u.noteDraft || '' });
    inp.setAttribute('aria-label', 'Why you skip this command, or what to do instead');
    inp.addEventListener('focus', () => { const n = inp.value.length; inp.setSelectionRange(n, n); }, { once: true });
    inp.addEventListener('input', () => { u.noteDraft = inp.value; });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); skip(); } });
    w.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault(); e.stopPropagation();
      delete u.noteDraft; delete u.noteField;
      const l = link(); w.replaceWith(l); l.focus();
    });
    const b = pbtn('Skip', skip);
    b.setAttribute('aria-label', 'Skip with this note');
    w.append(inp, b);
    return w;
  };
  return 'noteDraft' in u ? field() : link();
}
// Either Skip of the question (the plain one next to Run too) takes what the open field of Skip and say why… holds, so a
// note is never dropped without a word. One that holds a saved password or a key Sleutel uses asks first, as the message
// box does (chat/send.js mayGoOut, with the same setting: Settings › Passwords & keys, 'Warn before sending a password in
// a message'): Cancel keeps the question, the field and what is in it, with the focus there; nothing goes out.
function skipWithNote(u, skip) {
  return async () => {
    if (!u.answer) return;
    const text = 'noteDraft' in u ? String(u.noteDraft || '') : '';
    const what = !!text.trim() && !(S.vaultOpts && S.vaultOpts.warnSend === false) && secretIn(text);
    if (what && !await confirmDialog(what === 'key' ? 'Send a key?' : 'Send a saved password?',
      `This note holds ${what === 'key' ? 'one of the keys Sleutel uses' : 'one of your saved passwords'}. It would go to ${goesTo(u.prov || S.provider)}, with the skip.`, 'Send anyway', { danger: true })) {
      if (u.noteField && u.noteField.isConnected) u.noteField.focus({ preventScroll: true });
      return;
    }
    if (!u.answer) return;
    u.note = text; skip();
  };
}
// The page's question before the actions of a turn on the screen of a paired device (design device-control 2.5, 2.6),
// under the first of their steps: why it asks, each action as the device will do it, and Run, Skip, Run all and When to
// ask… as under a command. What is typed is shown in full, with the characters that are hard to see marked: the person
// approves what goes to their computer. It lives in the page's memory (uiOf(st).acts), never in the stored chat.
// The files of a turn on a device (files) are asked about the same way, each file as the device will name it.
function screenAskEl(st) {
  const u = uiOf(st), w = el('div', 'cmd-ask cmd-device screen-ask'), why = el('span'), acts = u.acts || [], many = acts.length > 1, files = st.t === 'files';
  if (!u.askId) u.askId = 'ask-' + uid();
  why.id = u.askId; w.setAttribute('role', 'group'); w.setAttribute('aria-labelledby', why.id);
  why.textContent = files ? (st.ask === true ? `Sleutel asks before it uses the files of “${st.computerName || 'the device'}”.`
    : `Sleutel asks first, because ${many ? 'these files are' : 'this file is'} on ${String(st.ask).replace(/^runs on /, '')}.`)
    : st.ask === true ? `Sleutel asks before it uses the screen of “${st.computerName || 'the device'}”.`
      : `Sleutel asks first, because ${many ? 'these actions' : 'this action'} ${many ? String(st.ask).replace(/^runs /, 'run ') : st.ask}.`;
  const list = el('ol', 'screen-acts');
  for (const a of acts) list.appendChild(el('li')).textContent = commandAsShown(a);
  w.append(why, list);
  const hard = acts.reduce((n, a) => n + hardToSee(a), 0);
  if (hard) w.appendChild(el('p', 'sbx-context')).textContent = `What is typed holds ${hard} character${hard === 1 ? '' : 's'} that ${hard === 1 ? 'is' : 'are'} hard to see; ${hard === 1 ? 'it is' : 'they are'} shown as ⟦U+…⟧.`;
  const go = v => () => {
    if (!u.answer) return;
    const next = w.contains(document.activeElement) ? [...document.querySelectorAll('#thread .cmd-ask')].find(q => q !== w) : null;
    u.answer(v);
    if (next) next.querySelector('button').focus({ preventScroll: true });
  };
  // When to ask… opens the device's Ask in Sleutel too, in its row of Paired devices (paired/settings.js).
  const how = u.how = pbtn('When to ask…', () => {
    openSettingsAt('pairedOpts-' + u.device);
    $('settings').addEventListener('close', () => { if (u.answer && u.how.isConnected && !document.querySelector('dialog[open]')) u.how.focus(); }, { once: true });
  }, 'btn-link');
  const all = u.allOn ? pbtn(`Run all on “${u.allOn}”`, go('all')) : pbtn('Run all in this reply', go('all'));
  if (u.allOn) all.title = files ? `Uses the files of “${u.allOn}” for the rest of this reply without asking` : `Runs the further commands and actions of this reply on “${u.allOn}” without asking`;
  w.append(pbtn('Run', go('run'), 'btn btn-primary'), pbtn('Skip', go('skip')), all, how);
  keepFocus(w, u);
  firstDrawn(u, [why.textContent, ...acts.map((a, i) => `${i + 1}. ${commandAsShown(a)}`)].join(' '));
  return w;
}
/* ---- commands that run without asking (sandbox/allow.js) ---- */
// The list of an environment, or of the default one (S.sandbox.allow), as the settings hold it now. Each device of the
// person keeps it, and sync merges it as a set (core/sync-rules.js), so that one taken out stays out.
const allowListOf = e => e ? e.allow : S.sandbox.allow;
// What the step of a command says that ran without its question: the words that allowed it, and their end.
const ranAllowed = (entry, e) => `Ran without asking: “${entry.prefix}” is allowed in “${envName(e)}”${entry.until ? ` until ${untilText(entry.until)}` : ''}`;
// How long the words hold, after what their program can do (owner decision a): ls, cat, echo and the other programs
// that run nothing else until they are taken out, any other for 24 hours.
const lastingNote = (prefix, now) => [warnText(prefix), lastsUntilRemoved(prefix) ? 'Commands that start so stay allowed until you remove them from the list.'
  : `Commands that start so are allowed for 24 hours, until ${untilText(now + DAY)}.`].filter(Boolean).join(' ');
// Always allow… under a question that "always" asks (runOn sets uiOf(st).lasting). Its id is that of the question with
// -allow, the same in every drawing: the editor gives the focus back to it after Cancel (ui/editor.js addressOf, by id),
// also when the thread was drawn anew meanwhile, and finds nothing once the question has gone.
function lastingEl(st, u) {
  const b = pbtn('Always allow…', () => alwaysAllow(st, u), 'btn-link');
  b.id = u.askId + '-allow';
  b.title = `Always allow commands that start with “${u.lasting.prefix}” in “${envName(envNow(u.env))}”`;
  return b;
}
// The words to keep, offered from the command and editable. They are checked again on Save: plain words, a program that
// does not start others, and the first words of this very command. Kept in the environment the question is about, then
// the command runs, once the editor has closed.
function alwaysAllow(st, u) {
  const { prefix, envId } = u.lasting, name = () => envName(envId ? envById(envId) || envNow(u.env) : null);
  openEditor({ title: `Always allow commands that start with these words in “${name()}”`, saveLabel: 'Allow and run', size: 'm', values: { prefix },
    fields: [
      { id: 'allowAbout', type: 'note', label: `Sleutel then runs a command in “${name()}” without asking when its first words are exactly these, it is one line of plain words `
        + '(no ; | & $ quotes or other signs of the shell) and it is not risky. It runs without the login profile and finds programs only in the folders of the image, so a program of the same name that another command put in '
        + '~/.local/bin does not run in its place, and one that a command installed in the home folder (pip, npm -g) is not found. What a command writes in the files a program reads (package.json, a Makefile, the settings of Git) can still change what it does, so list only commands you would let run on their own. '
        + (envId ? `The editor of “${name()}” lists them.` : 'Settings › Computer lists them, under Options for Default.') },
      { id: 'prefix', label: 'Commands that start with', attrs: { spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off' } },
      { id: 'allowWarn', type: 'note', label: v => prefixRefusal(v.prefix) || lastingNote(v.prefix, Date.now()) },
    ],
    onSave: v => {
      const p = v.prefix.split(/[ \t]+/).filter(Boolean).join(' '), no = prefixRefusal(p);
      if (no) return ['prefix', no];
      if (!startsWithPrefix(p, st.command)) return ['prefix', `This command does not start with “${p}”. Use its first words as they are.`];
      const e = envId ? envById(envId) : null;
      if (envId && !e) return 'This environment was deleted meanwhile.';
      const now = Date.now(), held = heldIn(allowListOf(e), now), at = held.findIndex(x => x.prefix === p), entry = keptFor(p, now);
      if (at < 0 && held.length >= ALLOW_MAX) return ['prefix', `An environment can have at most ${ALLOW_MAX} of these. Remove one first.`];
      const list = keptAs(held);
      if (at < 0) list.push(entry); else list[at] = entry;
      if (e) e.allow = list; else S.sandbox.allow = list;
      envsChanged();
      toast(`Commands that start with “${p}” now run without asking in “${envName(e)}”${typeof entry === 'string' ? '' : ` until ${untilText(entry.until)}`}.`);
      // The close event comes after the dialog's own focus return (ui/dialog.js), which put the focus on this button.
      $('editor').addEventListener('close', () => runAllowed(u), { once: true });
    } });
}
// Once the editor has closed: the command runs when its question still waits and still says where it would run (else
// the line says it anew and the command waits, as at Run), and the focus goes on as at Run: to the Run of another
// question that waits, else on a computer to the message box, else nowhere (a phone keeps its keyboard down).
function runAllowed(u) {
  if (!u.answer) return;
  if (u.where && u.where.isConnected && u.where.textContent !== whereNow(u.env)) { u.where.textContent = whereNow(u.env); toast('Where this command runs has changed. Check it, then choose again.'); return; }
  const why = document.getElementById(u.askId), w = why && why.closest('#thread .cmd-ask');
  const next = [...document.querySelectorAll('#thread .cmd-ask')].find(q => q !== w);
  u.answer('run');
  if (next) next.querySelector('button').focus({ preventScroll: true });
  else if (!isSmall()) parkFocus();
  else if (w && w.contains(document.activeElement)) document.activeElement.blur();
}
// The lines of a command as its question counts them (trailing empty lines are no lines), and its first line that is not
// blank, cut at 120 characters; more: there is more to it than that line.
function linesOf(command) {
  const lines = String(command || '').replace(/\n+$/, '').split('\n'), i = lines.findIndex(l => l.trim());
  const first = i < 0 ? '' : lines[i].trim();
  return { count: lines.length, first: first.slice(0, 120), more: first.length > 120 || (i >= 0 && lines.slice(i + 1).some(l => l.trim())) };
}
// The first drawing of a question that is in the page tells a screen reader of it, once per step (uiOf(st).announced), in
// #replyNews, the status line outside the thread (index.html): the thread is drawn anew for every change and for news, and
// an alert in it would be read again each time. The first drawing also gives Run the focus, when nothing has it (the
// focus went with a drawing, or with the message box blurred before the send): a keyboard user is then at the question.
// A focus in the message box, a dialog or anywhere else stays, also on Send: a click on it leaves the focus there, on
// what is Stop reply while the reply is written, which keeps it. That chance is used up at the first drawing whatever it did
// (uiOf(st).firstFocus), so that a later drawing, after a click beside the buttons let go of them, never takes the focus,
// where a Space or an Enter meant for the page would answer the question (keepFocus keeps a focus that is on it).
// The message box is no "something else" while an answered question put the focus there (parkFocus) and the person has
// not used it since: the next question of the reply takes the focus from it as from the top of the page, so a keyboard
// user goes on from question to question.
function firstDrawn(u, said) {
  const first = !u.firstFocus;
  u.firstFocus = true;
  queueMicrotask(() => {
    const why = document.getElementById(u.askId), q = why && why.closest('#thread .cmd-ask');
    if (!q) return;
    const line = $('replyNews');
    if (!u.announced && line) { u.announced = true; line.textContent = said; }
    const a = document.activeElement, run = q.querySelector('button');
    if (first && run && (!a || a === document.body || (parked && a === parked))) { parked = null; run.focus({ preventScroll: true }); }
  });
}
// The focus put in the message box after a question was answered (go in sandboxAskEl, runAllowed), held for the next
// question of the reply (firstDrawn) until the person uses the box: types or presses a key in it, clicks or taps it, or
// moves the focus from it to something else. A window that loses the focus and gets it back (another app meanwhile)
// is no use of the box.
let parked = null, unpark = null;
function parkFocus() {
  if (unpark) unpark.abort();
  parked = unpark = null;
  const box = $('input');
  box.focus({ preventScroll: true });
  if (document.activeElement !== box) return;
  const off = unpark = new AbortController(), used = () => { parked = null; off.abort(); };
  parked = box;
  for (const k of ['input', 'keydown', 'pointerdown']) box.addEventListener(k, used, { signal: off.signal });
  box.addEventListener('focusout', e => { if (e.relatedTarget) used(); }, { signal: off.signal });
}
// The question under a command on a paired device whose output waits for an OK under the privacy mask (design
// device-control 5.2): it shows the output above it, says why the mask cannot vouch for it, and sends it only on Send.
function holdEl(st) {
  if (uiOf(st).hold === 'screen') return shotHoldEl(st);
  const u = uiOf(st), w = el('div', 'cmd-ask cmd-hold'), why = el('span'), ask = el('p', 'sbx-context');
  why.textContent = { putBack: HOLD_WORDS.putBack, filesBack: HOLD_WORDS.filesBack, filesEncoded: HOLD_WORDS.filesEncoded }[u.hold] || HOLD_WORDS.encoded;
  ask.textContent = u.hold === 'filesBack' || u.hold === 'filesEncoded' ? HOLD_WORDS.filesAsk(u.service) : HOLD_WORDS.ask(u.service);
  const go = v => () => {
    if (!u.answer) return;
    const next = w.contains(document.activeElement) ? [...document.querySelectorAll('#thread .cmd-ask')].find(q => q !== w) : null;
    u.answer(v);
    if (next) next.querySelector('button').focus({ preventScroll: true });
  };
  w.append(why, ask, pbtn('Send', go('send'), 'btn btn-primary'), pbtn('Don\'t send', go('no')), pbtn('Send all of this reply', go('all')));
  keepFocus(w, u);
  return w;
}
// The question under a screenshot of a paired device that waits for Send under the privacy mask (design device-control
// 5.3): the picture is above it in its step; it goes out only on Send.
function shotHoldEl(st) {
  const u = uiOf(st), w = el('div', 'cmd-ask cmd-hold screen-hold'), why = el('span');
  if (!u.askId) u.askId = 'ask-' + uid();
  why.id = u.askId; w.setAttribute('role', 'group'); w.setAttribute('aria-labelledby', why.id);
  why.textContent = SHOT_WORDS.ask(u.service);
  const go = v => () => {
    if (!u.answer) return;
    const next = w.contains(document.activeElement) ? [...document.querySelectorAll('#thread .cmd-ask')].find(q => q !== w) : null;
    u.answer(v);
    if (next) next.querySelector('button').focus({ preventScroll: true });
  };
  w.append(why, pbtn('Send', go('send'), 'btn btn-primary'), pbtn('Don\'t send', go('no')), pbtn('Send all screenshots of this reply', go('all')));
  keepFocus(w, u);
  firstDrawn(u, why.textContent);
  return w;
}
// The thread is drawn anew for every change of the reply and for news from the server, and the question with it. A
// question that had the focus keeps it, on the same button, so that a keyboard user stays at Run and Skip: the question
// remembers its button while the focus is on it (u.focus), forgets it when the focus goes to something else, and its new
// drawing takes the focus once the old one is gone, unless something else has it by then.
function keepFocus(w, u) {
  const buttons = () => [...w.querySelectorAll('button, input')];
  w.addEventListener('focusin', e => { u.focus = buttons().indexOf(e.target); });
  w.addEventListener('focusout', e => {
    if (e.relatedTarget) { if (!w.contains(e.relatedTarget)) u.focus = -1; return; }
    // No new focus: a click on something that takes none (forget), this drawing taken out of the page (keep), or the
    // window left (keep: the focus stays on the button meanwhile).
    queueMicrotask(() => { if (w.isConnected && !w.contains(document.activeElement)) u.focus = -1; });
  });
  if (u.focus >= 0) queueMicrotask(() => {
    const a = document.activeElement, b = buttons()[u.focus];
    if (b && w.isConnected && (!a || a === document.body)) b.focus({ preventScroll: true });
  });
}
/* ---- running a command ---- */
export const sbxState = new Map();         // chat + environment -> { gen, up, sigs: the attachments that are in that sandbox, at }
// The sandboxes of each private chat, by its id: the box of every answer runOn had for it in an environment whose
// workspace is the chat's own. A shared workspace holds the work of every chat of its environment and is named apart
// (runner/lib/sandbox.js boxName), so it is never among them. A private chat lives in this page only, so this page saw
// every answer it had; the list of the server, asked before a command, would not hold the sandbox that command made.
// The terminal of the chat notes the boxes of its answers here too (sandbox/terminal.js).
const CHAT_BOXES = new Map();
export function keepChatBox(chat, e, box) {
  if (!chat || !chat.private || typeof box !== 'string' || !box || (e && e.scope === 'shared')) return;
  if (!CHAT_BOXES.has(chat.id)) CHAT_BOXES.set(chat.id, new Set());
  CHAT_BOXES.get(chat.id).add(box);
}
// A private chat that goes takes its sandboxes along, with their files (features/private.js): when it is left, and when
// the page goes, with keepalive, as a request that outlives the page. Only a chat whose commands ran in a sandbox here:
// for any other the stop would only add a line to the activity log. A server that stops by chat ('stop-chat') gets one
// stop for the chat, which leaves the shared workspaces alone; another one stop per sandbox of the chat.
// A stop that got no answer (the browser offline, the sandbox service not answering) is sent again when the browser is
// online again, a minute later, or with the next stop of a private chat, for an hour at most: the server would keep the
// sandbox with its files until its idle time. Any other answer is the last word. The page that goes sends a chat's stop
// once (features/private.js leaves at beforeunload and again at pagehide): the second time nothing new of it is known.
// Delete environment sends its stop this way too (sandbox/editor.js). sendStop resolves true when the server answered
// 2xx, false when the stop is kept to be sent again, and null when the server refused it otherwise (or after an hour).
const stopKept = body => fetch('/api/sandbox/stop', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify(body) })
  .then(res => { if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { status: res.status }); });
const STOPS_LEFT = new Map();             // a stop that got no answer, as sent (JSON) -> how often it went
const LEFT_WITH_PAGE = new Set();         // the chats whose stop went as the page goes
let stopsTimer = 0;
const STOP_TRIES = 60;                    // one a minute, for an hour
const unanswered = err => !err || !err.status || err.status === 502 || err.status === 504;
export function sendStop(body, keepalive) {
  const k = JSON.stringify(body);
  return (keepalive ? stopKept(body) : sbxCall('stop', body)).then(() => { STOPS_LEFT.delete(k); return true; }, err => {
    const tries = (STOPS_LEFT.get(k) || 0) + 1;
    if (!unanswered(err) || tries > STOP_TRIES) { STOPS_LEFT.delete(k); return null; }
    STOPS_LEFT.set(k, tries);
    if (!stopsTimer) { stopsTimer = setTimeout(stopsAgain, 60000); addEventListener('online', stopsAgain); }
    return false;
  });
}
// The kept stop of a deleted environment is dropped, not sent, once an environment of its id is back (Add ARTEX again,
// whose id is always artex, or a restore): its workspace is in use again, and the stop would wipe it.
function stopsAgain(keepalive = false) {
  clearTimeout(stopsTimer); stopsTimer = 0; removeEventListener('online', stopsAgain);
  return [...STOPS_LEFT.keys()].map(k => {
    const body = JSON.parse(k);
    if (body.env && envById(body.env)) { STOPS_LEFT.delete(k); return Promise.resolve(null); }
    return sendStop(body, keepalive === true);
  });
}
export async function dropChatSandboxes(chat, { keepalive = false } = {}) {
  if (!chat || typeof chat.id !== 'string') return;
  const boxes = [...(CHAT_BOXES.get(chat.id) || [])];
  const ran = boxes.length > 0 || (chat.messages || []).some(m => m && Array.isArray(m.steps) && m.steps.some(st => st && st.t === 'cmd' && !isDevice(st.computer)));
  const again = stopsAgain(keepalive);
  if (keepalive && LEFT_WITH_PAGE.has(chat.id) && !boxes.length) { await Promise.all(again); return; }
  // What this page knows of them goes too: a chat that comes back (the page shown again from the browser's history)
  // sends its files again to the new sandbox its next command gets.
  CHAT_BOXES.delete(chat.id);
  for (const k of [...sbxState.keys()]) if (k.startsWith(chat.id + '|')) sbxState.delete(k);
  if (!ran) { await Promise.all(again); return; }
  if (keepalive) LEFT_WITH_PAGE.add(chat.id);
  if (!sbxInfo && !keepalive) await sbxLoad();
  const stops = sbxHas('stop-chat') ? [{ session: chat.id, wipe: true }] : boxes.map(box => ({ box, wipe: true }));
  await Promise.all([...again, ...stops.map(b => sendStop(b, keepalive))]);
}
// What one request takes of the attached files, and the command of a request that only puts files in.
const FILES_PER = 30, FILES_MAX = 20e6, FILES_ONLY = ': putting the attached files in /workspace/data';
const clipText = (t, max = 16000) => t.length <= max ? t : t.slice(0, Math.floor(max * 0.55)) + `\n… [${t.length - max} characters left out] …\n` + t.slice(-Math.floor(max * 0.4));
const aborted = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
// The status of the server, waited for once a page (sandbox/tool.js runOn): at most ten seconds, and Stop ends the wait.
let statusWait = null;
const waitForStatus = signal => {
  statusWait = statusWait || Promise.race([sbxLoad(), new Promise(r => setTimeout(r, 10000))]);
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(aborted());
    const stop = () => reject(aborted());
    signal.addEventListener('abort', stop, { once: true });
    statusWait.then(() => { signal.removeEventListener('abort', stop); resolve(); });
  });
};
export const sbxPause = (ms, signal) => new Promise((resolve, reject) => {
  if (signal && signal.aborted) return reject(aborted());
  const t = setTimeout(resolve, ms); if (signal) signal.addEventListener('abort', () => { clearTimeout(t); reject(aborted()); }, { once: true });
});
// The command as it runs (run) and as the step shows it (shown). This is the one place that decides whether the real
// values go into it (the computer a command names will be looked up next to it). Under the privacy mask it runs as the
// service wrote it, placeholders and all: whatever it prints, in whatever form (base64, rev, a hash), then holds no
// private value the service did not get as a placeholder. Without the mask a placeholder from an earlier turn gets its
// real value, as the person would have written it. The step shows the real values either way.
function commandOf(chat, prov, asked) {
  const wrote = String(asked || ''), shown = unmaskText(chat, wrote);
  return { run: maskOn(chat, prov) ? wrote : shown, shown };
}
const WITH_PLACEHOLDERS = 'Ran with placeholders for private values (privacy mask). Turn the mask off for a command that needs the real values.';
// The server keeps only so much of what a command prints (the model is told '[output was cut off]'): the step says so
// where the person looks, as what it shows is then not all the command printed.
const CUT_OFF = 'The server kept only the first part of the output';
/* ---- the commands of a round ---- */
export const LIMIT_TEXT = `Not run: the limit of ${SANDBOX_MAX_ROUNDS} command rounds for one reply was reached. Give your answer now with what you have.`;
// What the model is told of a command the page could not send as the sign-in to this site ran out (runOn).
const SIGNED_OUT_TEXT = 'Not run: the user is signed out of this site and has to sign in again in another tab. Nothing reached the sandbox. '
  + 'Do not run this or other commands until the user says they signed in.';
// The same for a job of a paired device the page could not send (paired/run.js post: auth), named as the model knows it.
const SIGNED_OUT_DEVICE = name => `Not run: the user is signed out of this site and has to sign in again in another tab. Nothing reached the device “${name}”. `
  + 'Do not run this or other commands until the user says they signed in.';
const SCREEN_LIMIT_TEXT = `Not run: the limit of ${SCREEN_MAX_ROUNDS} rounds of commands and screen actions for one reply was reached. Give your answer now with what you have.`;
// The rounds a reply may take: more when it offers a screen (chat/send.js).
export const roundsFor = offer => offer && offer.screen ? SCREEN_MAX_ROUNDS : SANDBOX_MAX_ROUNDS;
// What each reply read of the computers: seen, the computers whose output came back in a round that has ended; ok, per
// computer, the computers whose output the person's Run or Run all on the question about it (askReach) covered. In
// memory only, by reply. before: the computers whose output earlier replies of the chat read, from its stored steps
// (core/computers.js seenBefore), so that it holds after a reload too: the model reads the whole chat in every reply.
// It counts where a paired device is on either side (design device-control 2.6); between two sandboxes the rule stays
// what it was, per reply.
const REACH = new WeakMap();
const reachOf = (chat, msg) => { let r = REACH.get(msg); if (!r) REACH.set(msg, r = { seen: new Set(), ok: new Map(), before: new Set(seenBefore(chat, msg)) }); return r; };
// The steps of a work plan (features/plan.js) are replies of their own that follow each other while nobody sends a
// message: what an earlier step of the same run of the plan read counts as read in the later ones. Kept by chat and
// plan, as a sync can give the chat a new object; Run all stays per reply.
const PLAN_READ = new Map();
function readBy(chat, msg) {
  const list = Array.isArray(chat.messages) ? chat.messages : [], i = list.indexOf(msg), q = i > 0 ? list[i - 1] : null;
  if (!q || !q.planStep || !chat.plan || typeof chat.plan !== 'object') return reachOf(chat, msg);
  const k = chat.id + '|' + chat.plan.created;
  if (!PLAN_READ.has(k)) {
    PLAN_READ.set(k, { seen: new Set(), ok: new Map(), plan: true, before: new Set(seenBefore(chat, msg)) });
    if (PLAN_READ.size > 50) PLAN_READ.delete(PLAN_READ.keys().next().value);
  }
  return PLAN_READ.get(k);
}
// Waits for the answer to the question under step st (sandboxAskEl, or the one about an output held back), with the chat
// marked in the list at the side meanwhile and a notification when the person allowed those and Sleutel is in the
// background. Every end of it (an answer, Stop, any other end of the reply) takes the question and the mark away.
async function answerOf(chat, st, signal, queue) {
  waitOn(chat.id); queue(); renderList();
  notifyWaiting(chat.id);
  try {
    return await new Promise((resolve, reject) => { uiOf(st).answer = resolve; if (signal.aborted) reject(aborted()); else signal.addEventListener('abort', () => reject(aborted()), { once: true }); });
  } finally { delete st.ask; uiOf(st).answer = null; waitOff(chat.id); renderList(); }
}
// The output of a command on one computer can carry text written to steer the model (a page fetched, a file read), and
// the model is the only thing that carries data from one computer to another. So a command on a computer that reaches
// more of the network than one whose output this reply (or this run of a work plan) read in an earlier round is asked
// about first, in every mode of asking and also after Run all, once per reply, computer and computer read: Run covers
// only the computers the question named, so output read later on another one is asked about again. The question says
// why. Calls of one round were written before that round's output, so they never ask for this reason. Gives { from: the
// computers read, text }, or null when there is nothing to ask.
// A paired device (design device-control 2.6) is the person's own computer, which reaches more than any sandbox: a
// command there asks after the chat read the output of a sandbox or of another device (what came from there could act
// there), and a command on a computer with a network, or on another device, asks after the chat read from a device (it
// could send that out). Both count what the whole chat read, earlier replies too (reach.before). A device key is read as
// a device first (core/computers.js factsOf), never as the Default sandbox it would fall back on as no environment.
function askReach(chat, at) {
  const { key, offer, reach } = at, covered = reach.ok.get(key) || new Set();
  const envAt = k => envKey(k) ? envById(envKey(k)) || offer.envs[offer.keys.indexOf(k)] || null : null;
  const facts = k => factsOf(k, envAt, envNet(null), isDevice(k));
  const phone = k => { const d = deviceById(k); return !!d && (d.kind === 'phone' || d.os === 'android'); };
  const nameOf = k => offer.keys.includes(k) ? offer.shown[offer.keys.indexOf(k)] : k === UNNAMED ? '' : usedName(chat, k);
  const where = k => {
    if (isDevice(k)) return `“${nameOf(k) || 'device'}” (${phone(k) ? 'your own phone' : NET_TEXT.device})`;
    const n = nameOf(k), f = facts(k);
    return !n ? 'a sandbox' : f ? `“${n}” (${NET_TEXT[envNet(envAt(k))]})` : `“${n}”`;
  };
  const listOf = l => l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}` : l[0];
  const here = isDevice(key), more = [], act = [], out = [];
  for (const a of new Set([...reach.seen, ...reach.before])) {
    if (a === key || covered.has(a)) continue;
    if (isDevice(a)) { if (carriesOut(facts(key), facts(a))) out.push(a); }
    else if (here) act.push(a);                                          // a device reaches more than any sandbox
    else if (reach.seen.has(a) && reachesMore(facts(key), facts(a))) more.push(a);
  }
  if (!more.length && !act.length && !out.length) return null;
  // A workspace that all chats of an environment share, without a network of its own, sends nothing out: what is copied
  // there reaches the other chats of that environment, which is what the question says then.
  const f = facts(key), spread = !here && !!f && f.scope === 'shared' && !['limited', 'open'].includes(f.net);
  const parts = [
    more.length ? `after this ${reach.plan ? 'work plan' : 'reply'} read the output of ${listOf(more.map(where))}, so it could send that output out` : '',
    act.length ? `after this chat read the output of ${listOf(act.map(where))}, so what came from there could act on your ${phone(key) ? 'phone' : 'computer'}` : '',
    out.length ? `after this chat read from your own device${out.length > 1 ? 's' : ''} ${listOf(out.map(k => `“${nameOf(k) || 'device'}”`))}, so ${spread ? 'what it read there could reach the other chats that share its workspace' : 'it could send what it read there out'}` : ''];
  return { from: [...more, ...act, ...out], text: `runs on ${where(key)} ${parts.filter(Boolean).join(', and ')}` };
}
// Runs the run_command calls of one round of a reply and gives their results in the order of the calls, as the request
// formats hand them back. Each call goes to the computer it names (computerFor); the calls for one computer run one
// after another, in their order, and those for different computers at the same time. A step that waits for an earlier
// one on its computer says so (queued) until it starts. Stop ends every call: this waits for all of them, so that no
// step and no file list is still being written when the reply ends, and only then gives the stop on. Past the limit of
// rounds every call is answered without running, and its step is done at once.
export async function sandboxCalls(chat, prov, calls, offer, signal, queue, msg, { limit = false } = {}) {
  if (limit) {
    calls.forEach(c => {
      if (!c.st) return;
      if (isScreenCall(c)) Object.assign(asScreen(c.st, offer), { label: `Not done on “${c.st.computerName || 'the device'}”`, error: 'Past the most rounds one reply may take' });
      if (c.name === FILES_TOOL) Object.assign(asFiles(c.st), { label: 'Not done', error: 'Past the most rounds one reply may take' });
      c.st.done = true;
    });
    queue(); return calls.map(() => offer && offer.screen ? SCREEN_LIMIT_TEXT : LIMIT_TEXT);
  }
  const reach = readBy(chat, msg), round = { got: new Set() }, results = new Array(calls.length), groups = new Map();
  calls.forEach((c, i) => {
    // A call of the screen goes to the one device whose screen the reply offers (design device-control 1.4); without one
    // it runs nothing.
    if (isScreenCall(c)) {
      if (!offer.screen) { results[i] = noScreen(c, queue); return; }
      if (c.st) asScreen(c.st, offer);
      if (!groups.has(offer.screen.key)) groups.set(offer.screen.key, []);
      groups.get(offer.screen.key).push(i);
      return;
    }
    // A call of the files of a device goes to the device it names, or to the one device whose files the reply offers.
    if (c.name === FILES_TOOL) {
      const k = filesKeyFor(chat, offer, c.input && c.input.computer);
      if (k === null) { results[i] = noFiles(chat, offer, c, queue); return; }
      if (c.st) asFiles(c.st, offer, k);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(i);
      return;
    }
    const asked = c.name === RUN_TOOL.name && c.input ? c.input.computer : undefined, key = computerFor(chat, offer, asked);
    if (key === null) { results[i] = noComputer(chat, prov, offer, c, asked, queue); return; }
    // Each step says its computer from the start of the round, also while it waits for an earlier one there.
    if (offer.multi && c.st) Object.assign(c.st, { computer: key, computerName: offer.shown[offer.keys.indexOf(key)] });
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  for (const list of groups.values()) list.slice(1).forEach(i => { if (calls[i].st) calls[i].st.queued = true; });
  // A call that fails for another reason than Stop (the privacy mask could not read an output) ends the round: the
  // others are stopped then too, as the reply ends with that error.
  const ctl = new AbortController(), stop = () => ctl.abort();
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
  try {
    // The calls of one computer run in their order. Consecutive calls of the screen are one batch, which the device asks
    // one question for (paired/actions.js batchesOf; design 2.3); a command between them runs on its own, as always.
    const settled = await Promise.allSettled([...groups].map(async ([key, list]) => {
      try {
        for (const part of batchesOf(list.map(i => calls[i]))) {
          const idx = part.calls.map(j => list[j]);
          idx.forEach(i => { if (calls[i].st) delete calls[i].st.queued; });
          if (part.screen) (await onScreen(chat, prov, idx.map(i => calls[i]), ctl.signal, queue, msg, { key, offer, reach, round })).forEach((r, k) => { results[idx[k]] = r; });
          else if (part.files) (await onFiles(chat, prov, idx.map(i => calls[i]), ctl.signal, queue, msg, { key, offer, reach, round })).forEach((r, k) => { results[idx[k]] = r; });
          else results[idx[0]] = await runOn(chat, prov, calls[idx[0]], ctl.signal, queue, msg, { key, offer, reach, round });
        }
      } catch (e) { stop(); throw e; }
    }));
    // What ended the round: Stop, or else the failure that stopped the other computers (not their being stopped).
    const failed = settled.filter(x => x.status === 'rejected').map(x => x.reason);
    if (failed.length) throw signal.aborted ? aborted() : failed.find(e => !e || e.name !== 'AbortError') || failed[0];
  } finally {
    signal.removeEventListener('abort', stop);
    calls.forEach(c => { if (c.st) delete c.st.queued; });
    round.got.forEach(k => reach.seen.add(k));
  }
  return results;
}
// The step of a call of the screen: one of the screen, on its device (formats/shared.js makes it so when the name is
// known in time; a call the model made otherwise gets it here).
function asScreen(st, offer) {
  if (st.t !== 'screen') { st.t = 'screen'; st.act = st.act || ''; }
  delete st.command;
  if (offer && offer.screen) Object.assign(st, { computer: offer.screen.key, computerName: offer.shown[offer.keys.indexOf(offer.screen.key)] });
  return st;
}
// A call of the screen in a reply that offers none (no device shows its screen, or the model cannot see pictures).
function noScreen(c, queue) {
  Object.assign(asScreen(c.st || {}), { label: 'No screen in this reply', error: 'No device shows its screen in this reply', done: true }); queue();
  return { text: 'Not done: no screen is offered in this reply. Use the tools you have.', error: true };
}
// A call that names no computer of the offer runs nothing: the model is told which there are, by their names as it knows
// them (under the privacy mask masked, also the one name of a single computer), and can try again.
function noComputer(chat, prov, offer, c, asked, queue) {
  const st = c.st || {}, name = String(asked), sent = n => maskOn(chat, prov) ? maskText(chat, n) : n;
  Object.assign(st, { error: `No computer called “${unmaskText(chat, name)}” for this message`, done: true }); queue();
  return `The command was not run: there is no computer called “${name}” for this message. Use one of: ${offer.names.map(n => `“${sent(n)}”`).join(', ')}.`;
}
// One call, as a reply of a chat with one computer has always run it: on the main computer of what the chat offers now.
export function sandboxTool(chat, prov, c, signal, queue, msg) {
  const offer = offerNow(chat, prov, maskOn(chat, prov));
  if (!offer) { Object.assign(c.st || {}, { error: 'No computer is switched on for this chat', done: true }); queue(); return 'The command was not run: no computer is switched on for this chat. Tell the user; they can switch one on in the Computer menu (the + button).'; }
  return sandboxCalls(chat, prov, [c], offer, signal, queue, msg).then(r => r[0]);
}
// One command on the computer at.key of the offer at.offer, in a round (at.round: what came back in it) of a reply that
// read what at.reach says. With one computer in play every text, field and step is what it was before a chat could
// have several; with more, the steps and the reply say which computer, and the texts name it.
async function runOn(chat, prov, c, signal, queue, msg, at) {
  const st = c.st || {}; st.done = false;
  if (c.name !== RUN_TOOL.name) { st.error = 'Unknown tool'; st.done = true; return `Unknown tool: ${c.name}`; }
  if (isDevice(at.key)) return onDevice(chat, prov, c, signal, queue, msg, at);
  const { key, offer } = at, i = offer.keys.indexOf(key), called = offer.names[i], named = offer.shown[i];
  const { run: command, shown: asShown } = commandOf(chat, prov, c.input.command); st.command = asShown;
  if (offer.multi) Object.assign(st, { computer: key, computerName: named });
  queue();
  if (!command.trim()) { st.error = 'Empty command'; st.done = true; return 'The command was empty.'; }
  // The first command of a chat that follows the environment for new chats pins it to what this reply was offered,
  // never to what that environment is by now: a chat stays on the computers it started on.
  const pin = pinOf(chat, offer.keys); if (pin) Object.assign(chat, pin);
  let e = envOfKey(key);
  // Never fall back to the default sandbox without saying so: it may reach more than the environment did.
  const refuse = (short, long) => { Object.assign(st, { error: short, done: true }); queue(); return `The command was not run: ${long}`; };
  if (envKey(key) && !e) return offer.several ? refuse('The environment of this computer no longer exists', `the environment of the computer “${called}” was deleted while this reply was written. Tell the user; they can switch on another computer in the Computer menu (the + button).`)
    : refuse('The environment of this chat no longer exists', 'the sandbox environment this chat was using no longer exists in the user\'s settings. Tell the user; they can pick another environment for this chat in the Computer menu (the + button).');
  if (e && !sbxNew()) await sbxLoad(true);
  if (e && !sbxNew()) return refuse(sbxInfo ? 'This environment needs a newer Sleutel server' : 'The server could not be reached to check the environment',
    sbxInfo ? `the environment “${envName(e)}” of this chat needs a newer Sleutel server, which only knows the default environment. Tell the user that install.sh has to be run on the server again.` : 'the Sleutel server could not be reached to check the environment of this chat. Try again in a moment.');
  if (e && envPkgs(e) && !sbxHas('packages')) await sbxLoad(true);
  if (e && envPkgs(e) && !sbxHas('packages')) return refuse('This server cannot install the extra packages of this environment',
    `the environment “${envName(e)}” of this chat lists extra packages, and this Sleutel server cannot install those: it is an older version, or it was turned off there. Tell the user: they can run install.sh on the server again, or take the extra packages out of the environment in Settings › Computer.`);
  const mode = (e && e.approve) || S.sandbox.approve || 'never', crossing = askReach(chat, at);
  const risk = mode === 'risky' || crossing ? riskOf(command, e, envNet(e)) : '';
  const why = crossing ? crossing.text + (risk ? `; it also ${risk}` : '') : mode === 'always' ? true : mode === 'risky' ? risk : '';
  // A command that "always" asks about can be allowed for good in its environment (sandbox/allow.js): one line of plain
  // words that starts with a prefix kept there, and is not risky, runs without the question. Never one that is asked
  // about for another reason (what this reply read on another computer, askReach), nor one with placeholders of the
  // privacy mask, where what runs is not what the person reads. Its question offers to keep its words (Always allow…).
  // Only a runner that runs such a command as a plain run (without the login profile, with the image's own PATH:
  // 'plain-run', runner/lib/run.js) lets it through; with any other, what an earlier command planted could run in its
  // place. Its status may not be there yet (the first message after a reload, a slow server): for a command a kept
  // prefix would let through, it is waited for, once a page and for ten seconds at most, so that the prefix holds then
  // too; a Stop ends that wait as it ends a question.
  if (why === true && !crossing && !sbxInfo && allowing(allowListOf(e), command)) await waitForStatus(signal);
  const plainAsk = why === true && !crossing && command === asShown && !riskOf(command, e, envNet(e)) && sbxHas('plain-run');
  let lasting = plainAsk ? allowing(allowListOf(e), command) : null;
  // The question before a command (also for one a kept prefix let through, when the server says it has to be asked
  // about after all: below). Gives what the model gets when it ends the command here, or '' to run it.
  const askFirst = async offerKeep => {
    // The step keeps the environment the question is about, where Run sends the command. While the question waits, the
    // chat is marked in the list at the side, so that it is found from any other chat. Run, Skip, Run all, Stop and every
    // other end of the reply take the mark away again.
    // In memory only, as the environment: whether what Run sends holds placeholders where the question shows real values,
    // and the computer Run all is for when the reply has several.
    uiOf(st).placeholders = command !== asShown; uiOf(st).prov = prov;
    uiOf(st).allOn = offer.several ? named : '';
    uiOf(st).lasting = offerKeep === true && proposedPrefix(command) ? { prefix: proposedPrefix(command), envId: e ? e.id : '' } : null;
    st.ask = typeof offerKeep === 'string' ? offerKeep : why; uiOf(st).env = e || null;
    const answer = await answerOf(chat, st, signal, queue);
    if (answer === 'all') allow(msg, key);
    if (answer === 'skip') return skipAnswer(chat, prov, msg, st, signal, queue);
    if (crossing) { const was = at.reach.ok.get(key) || new Set(); crossing.from.forEach(a => was.add(a)); at.reach.ok.set(key, was); }
    if (e && !envById(e.id)) return offer.several ? refuse('The environment of this computer no longer exists', `the environment of the computer “${called}” was deleted while the command waited for the user's OK. Tell the user; they can switch on another computer in the Computer menu (the + button).`)
      : refuse('The environment of this chat no longer exists', 'the sandbox environment of this chat was deleted while the command waited for the user\'s OK. Tell the user; they can pick another environment for this chat in the Computer menu (the + button).');
    e = envNow(e);                     // as the settings hold it now, which is what the line said when Run was chosen
    queue();
    return '';
  };
  if (why && !lasting && (crossing || !allowed(msg, key))) { const ended = await askFirst(plainAsk); if (ended) return ended; }
  // The environment as the server gets it, with the sandbox secrets given to it: only the default environment can have
  // none, and it gets them only from a server that knows environments (asked again when that is not known yet).
  if (!e && secretNames(null, true).length && !sbxNew()) await sbxLoad(true);
  let spec = runEnv(e, sbxNew());
  if (spec.error) return refuse(spec.error, spec.long);
  // Every answer hides each sandbox secret before the screen or the model gets any of it (hideRun), also the ones of other
  // environments: a shared workspace or a file can hold those.
  const secrets = allSecrets(), hide = res => hideRun(res, secrets);
  // Attached files go along once; the server says when the sandbox they went to is gone, and then they go again. What
  // does not go along is said to the model once for every change of what that is (fileNotes below). A file is known by
  // its signature (features/python.js fileSig), and only the files that go are read. Under the privacy mask they go as
  // the service sees them (maskedFiles), which the try below makes of them before anything goes.
  const state = chat.id + '|' + (e ? e.id : ''), masking = maskOn(chat, prov), sig = f => f.sig;
  let all = masking ? [] : runFiles(chat);
  const known = sbxState.get(state) || { gen: '', up: '', sigs: new Set(), at: 0, told: '' };
  if (!known.gen && Date.now() - known.at > 50 * 60000) known.sigs.clear();   // an older server does not say which sandbox this is
  const before = { gen: known.gen, up: known.up }, t0 = Date.now();
  // A request takes at most FILES_PER files and FILES_MAX bytes of them (api/lib/sandbox.js, runner/lib/files.js). What
  // does not fit with the command goes first, in requests that run nothing (FILES_ONLY) but put the files in, until the
  // rest fits. A file larger than FILES_MAX never goes, and the model is told (fileNotes). stuck: the server could not
  // put the files of such a request in; the next ones then go with the command, whose answer says why.
  // Under the mask a file can be too large only once masked (a short name repeated often: maskedFiles marks it grew),
  // which the person cannot help by sending a smaller file: those are named apart (grown), by the name they gave it.
  const oversize = () => { const big = all.filter(f => !known.sigs.has(f.sig) && f.size > FILES_MAX), name = f => f.own || f.name;
    return [big.filter(f => !f.grew).map(name), big.filter(f => f.grew).map(name)]; };
  let [tooBig, grown] = masking ? [[], []] : oversize(), stuck = false;
  // A file kept on the Sleutel server comes with load() (features/python.js runFiles): its bytes are fetched for the
  // request it goes in, and the request waits for them. One that could not be fetched stays out of this command, and the
  // model is told (fileNotes).
  const unfetched = new Map();
  const fetching = on => { if (on) st.wait = 'Fetching the attached files from the Sleutel server.'; else delete st.wait; queue(); };
  const nextBatch = () => {
    const send = []; let total = 0;
    for (const f of all) {
      if (known.sigs.has(f.sig) || f.size > FILES_MAX || unfetched.has(f.sig)) continue;
      if (send.length === FILES_PER || total + f.size > FILES_MAX) return { send, more: !stuck };
      total += f.size; send.push(f);
    }
    return { send, more: false };
  };
  // inFlight: a request is on its way that can start the command. One sent while the extra packages are installed, with
  // the files left out (gen 'none'), cannot: the server answers it before anything runs (runner/lib/run.js). Nor can one
  // that only puts files in. Any other can, also one that waits there for the setup or for another command of the
  // sandbox, as the command then starts within it: a Stop may come before that or while it runs.
  // replaced: why the server replaced the sandbox since this chat last heard from it (runner/lib/run.js told), from the
  // answer that said so, which can be one that only put files in. The step says it first, and so does what the model
  // gets (under several computers named by the name each knows), as the files and jobs of before may be gone.
  let r, inFlight = false, replaced = null, sweptFirst = false;
  const whyReplaced = () => replacedLine(replaced, offer.multi ? named : '');
  const replacedNote = () => { const t = replacedLine(replaced, offer.multi ? called : ''); return t ? `Note: ${t[0].toLowerCase()}${t.slice(1)}.` : ''; };
  // The hosts the person allowed in the network list of this environment since its last command (Allow <host> under a
  // step, sandboxStepMore): the model hears of them once, in the first result that tells it anything, right after why
  // the sandbox was replaced, so that it tries again what the list refused before. A stop tells it nothing, and keeps them.
  let opened = null;
  const allowedNote = () => { if (!opened) opened = takeAllowed(e);
    return opened.length ? `Note: the user allowed ${listed(opened)} in the network list of “${called}”: commands here may now reach ${opened.length > 1 ? 'them' : 'it'}.` : ''; };
  const leadNotes = () => [replacedNote(), allowedNote()].filter(Boolean).map(t => t + '\n').join('');
  // A request that may have reached the sandbox and whose answer did not come back: the browser had a connection when it
  // sent it, and the fetch failed without an answer of the server (the connection dropped, the page was being left); the
  // server answered, but the body did not arrive whole (sandbox/api.js sbxCall reads it as { error: 'HTTP 200' }); the
  // server says the sandbox took the command and did not answer in time (api/lib/sandbox.js: a 504 with lost) or stopped
  // answering while it ran (a 502 with lost); or nginx or Cloudflare answered in the place of the server (sbxCall: a 5xx
  // that is no JSON, with its why). The command may then have run, and its step and the model are told so (below). Any
  // other answer with a status is a refusal of the server: nothing ran. why: what the step and the model are told of it.
  const lostOn = async req => {
    const online = navigator.onLine !== false;
    let j;
    try { j = await req; } catch (err) { throw lostWhy(err, online); }    // sandbox/api.js: the why of each of these
    if (j && j.exit === undefined && /^HTTP 2\d\d$/.test(String(j.error || ''))) throw Object.assign(new TypeError('its answer came back cut off'), { lost: true });
    return j;
  };
  try {
    if (masking) { all = await maskedFiles(chat, runFiles(chat, true), signal, unfetched, fetching); [tooBig, grown] = oversize(); }
    for (let again = 0, building = false; ; ) {
      // While the server installs the extra packages there is no sandbox yet, so the files wait: the request says
      // it left files out, and the server asks for them as soon as there is a sandbox to put them in.
      const { send: picked, more } = building ? { send: [], more: false } : nextBatch();
      const send = [], files = [], was = st.wait, fetching = picked.some(f => f.load);
      if (fetching) { st.wait = 'Fetching the attached files from the Sleutel server.'; queue(); }
      for (const f of picked) {
        try { files.push({ name: f.name, b64: bytesToB64(f.load ? await f.load(signal) : f.bytes) }); send.push(f); }
        catch (err) { if (err.name === 'AbortError' || signal.aborted) throw err; unfetched.set(f.sig, f.name); }
      }
      if (fetching) { if (was === undefined) delete st.wait; else st.wait = was; queue(); }
      inFlight = !(building && all.length) && !more;
      // A private chat says so: the server's activity log then keeps neither its command nor the chat (api/lib/audit.js).
      r = hide(await lostOn(sbxCall('run', { session: chat.id, command: more ? FILES_ONLY : command, timeout: more ? 30 : Math.min(90, Math.max(1, +c.input.timeout_seconds || 60)), internet: !!S.sandbox.internet, ...spec,
        files, ...(building && all.length ? { gen: 'none', has: 1 } : known.gen && known.sigs.size ? { gen: known.gen, has: known.sigs.size } : {}), ...(chat.private ? { private: true } : {}), ...(lasting ? { plain: true } : {}) }, signal))
        // A server that cannot run it without the login profile after all (put back to an older runner since its
        // status was read) refuses it, and nothing ran: it is asked about as any other command, and the status read again.
        .catch(err => { if (lasting && err && err.status === 501) { sbxLoad(true); return { ask: 'plain' }; } throw err; }));
      inFlight = false;
      // A command a kept prefix let through that the sandbox did not run: the server cannot run it without the login
      // profile (above; nothing of the request reached a sandbox, its files go again), or the scripts of its environment,
      // which run in a login shell, would have to start first (runner/lib/run.js; its files are in, further below). It is
      // asked about as any other command, without offering to keep it again, and then sent as such.
      const askAfterAll = async why => {
        lasting = null;
        const ended = await askFirst(why);
        if (!ended) { spec = runEnv(e, sbxNew()); if (spec.error) return refuse(spec.error, spec.long); }
        return ended;
      };
      if (lasting && r.ask === 'plain') { const ended = await askAfterAll('would run in a login shell on this server'); if (ended) return ended; continue; }
      keepChatBox(chat, e, r.box);
      if (r.replaced) replaced = r.replaced;
      if (r.resend) { if (again++ >= 2) throw new Error('the sandbox was replaced while the command was on its way; try again'); known.gen = r.gen || ''; known.sigs.clear(); building = false; continue; }
      building = r.step === 'image' && r.setup === 'running';
      // 'queue': another command of this sandbox was still running, so nothing of this request reached the sandbox.
      // filesIn false: the files could not be put in /workspace/data, so they go along again with the next command.
      if (r.step !== 'image' && r.step !== 'queue') {
        // A file that went takes the place of the one of its name there: under the mask its masked copy that of the file
        // as it was sent before, and the file as it is that of the masked copy once the mask is off. The one it replaced
        // is forgotten, so that it goes again when it is wanted.
        if (r.filesIn !== false) send.forEach(f => { for (const s of known.sigs) if (s !== f.sig && s.startsWith(f.name + ':')) known.sigs.delete(s); known.sigs.add(f.sig); });
        else if (more) stuck = true;
        Object.assign(known, { gen: r.gen || '', up: r.up || '', at: Date.now() }); sbxState.set(state, known);
      }
      // The sandbox may have been cleaned out on the way (it was out of processes): that goes on to the answer of the command.
      if (lasting && r.ask === 'scripts') { if (r.swept) sweptFirst = true; const ended = await askAfterAll('would start the scripts of its environment, which run in a login shell'); if (ended) return ended; continue; }
      // Files in, nothing run: on to the next ones, and then the command.
      if (more && !r.setup && r.step !== 'queue') { st.wait = 'Putting the attached files in the sandbox.'; queue(); continue; }
      if (r.setup !== 'running' && r.setup !== 'ready') break;
      // The environment is still being prepared: the command has not run yet. Show how far that is and ask again. Extra
      // packages that wait while those of other environments are installed have a place in line (runner/lib/software.js),
      // which says more than the log.
      st.wait = r.setup !== 'running' ? 'Setup finished.' : r.step === 'queue' ? 'Another command is still running in this sandbox. This one runs when it is done.'
        : building && Number.isInteger(r.place) && r.place > 0 ? placeLine(r.place, e ? envName(e) : '')
          : `${building ? 'The extra packages' : 'The setup'} of ${e ? '“' + envName(e) + '”' : 'this environment'} ${building ? 'are being installed on the server' : 'is running'}. The end of the log:\n${String(r.log || '').trim().slice(-1500) || '(nothing yet)'}`; queue();
      if (Date.now() - t0 > 45 * 60000) throw new Error('the setup of this environment is taking too long');
      if (r.setup === 'running') await sbxPause(building ? 2500 : 1500, signal);
    }
  } catch (err) {
    // Stopped while a request that can start the command was on its way: it may have run in part, and its step says so
    // (ui/steps.js). Stopped before (a question, a pause between two requests, a request while the extra packages are
    // installed): it never ran, as the server does not start a command whose request was given up.
    if (err.name === 'AbortError') { delete st.wait; if (inFlight) st.stopped = true; throw err; }
    // The server stopped the sandbox for its disk limit while the command ran (runner/lib/run.js answers 507 with these
    // words then; its other 507s come before a command starts): it started, so the line above the steps counts it as
    // stopped (ui/step-lines.js).
    if (err.status === 507 && /^The sandbox was stopped because\b/.test(err.message)) st.stopped = true;
    // What is said here goes to the model without the privacy mask's reading (masked, below): the hosts the person
    // allowed wait for a result that has it.
    const lead = replacedNote() ? replacedNote() + '\n' : '';
    delete st.wait;
    // The answer of a request that could start the command was lost: it may have run, in part or to its end. It counts as
    // such above the steps (ui/step-lines.js), Retry under the reply says that its commands run again (it reads stopped,
    // ui/message-parts.js), and the model is told to look before it runs the command again. The page cannot tell whether
    // a request whose connection went reached the server, so the model is told only that: it may also not have run.
    if (err.lost && inFlight) {
      const why = err.why || err.message;
      Object.assign(st, { error: `Sleutel lost the answer of the sandbox (${why}), so this command may have run`, stopped: true, lost: true, done: true });
      if (whyReplaced()) st.note = whyReplaced(); queue();
      return `${lead}Sleutel did not get the answer of the sandbox (${why}): the command may have run, in part or to its end, or not at all. Check what it did (look at its files, or at what runs) before you run it again.`;
    }
    // A sign-in to this site that ran out (sandbox/api.js sbxCall: auth): the request never reached the Sleutel server,
    // so the command did not run. The step says to sign in from another tab, where a reload would end this reply, and the
    // line above the steps counts it as not run (ui/step-lines.js). The model is told to run nothing more until then:
    // every command would be refused the same way.
    if (err.auth) {
      Object.assign(st, { error: SIGNED_OUT_ELSEWHERE, done: true }); if (whyReplaced()) st.note = whyReplaced(); queue();
      return `${lead}${SIGNED_OUT_TEXT}`;
    }
    // The runner's own words for a sandbox or program that Docker did not make in time (runner/lib/run.js answers 504
    // with them) say already that the command did not run: they go as they are, not after the words that say it again.
    const whole = err.status === 504 && /^The sandbox computer did not answer in time\b/.test(err.message);
    // A failure of the Sleutel server with no sentence of its own (a bare word such as the API's 'Server error', a page
    // in its place, no answer at all) is said in the words of the sandbox's places (sandbox/api.js sbxWords); a sentence
    // of the server, and the page's own words of a failure before the server was asked, stay as they are.
    const said = (Number.isInteger(err.status) || err.unreached) && !sentenceOf(err.said) ? sbxWords(err) : err.message;
    st.error = whole ? err.message : 'The sandbox could not run it: ' + said; if (whyReplaced()) st.note = whyReplaced(); st.done = true; queue();
    return whole ? `${lead}${err.message}` : `${lead}The sandbox could not run the command: ${said}`;
  }
  delete st.wait;
  if (sweptFirst) r.swept = true;
  at.round.got.add(key);               // what this computer printed goes back to the model: later rounds count it read
  keepBox(msg, at, r);
  // Under the privacy mask, what goes back to the service is read for names by the local model first, as a message is
  // (features/mask.js readForNames): a command can print what is in a file the mask held back. While it reads, a step
  // says so; after, what it masked and what it could not read. Without that reading the step of the command says the latter.
  const masked = maskOutput(chat, prov, msg, st, signal, queue);
  const blocked = [...new Set((Array.isArray(r.blocked) ? r.blocked : []).map(h => String(h).replace(/:(443|80)$/, '')))].slice(0, 20);
  const blockedNote = blocked.length ? 'Refused by the network list: ' + blocked.join(', ') : '';
  // The hosts an environment of one's own refused stay with the step, with the environment, so that the step can offer to
  // allow them (sandboxStepMore) also after a reload and on another device. Default has no list of hosts to add to. A
  // private chat offers none: the click would write a host it tried into the settings, which the server keeps, and the
  // next command of another chat in that environment would hear of it.
  if (blocked.length && e && !chat.private) Object.assign(st, { blocked, envId: e.id });
  if (r.setup === 'failed' && r.step === 'image') {
    // The server tries a list again after an hour, or after two minutes when it only had no room for it: its log then
    // ends with what it said about that (runner/lib/software.js).
    const noRoom = /(^|\n)== (The server keeps at most|The disk of the server is nearly full)/.test(String(r.log || ''));
    Object.assign(st, { error: 'The extra packages of this environment could not be installed', output: clipText(String(r.log || '').trim(), 8000), ...(whyReplaced() ? { note: whyReplaced() } : {}), done: true }); queue();
    return masked(`${leadNotes()}The command was not run, because the extra packages of this sandbox environment could not be installed on the server.\n--- end of the install log ---\n${clipText(String(r.log || ''), 6000)}\nNo command can run in this environment until that is solved, so do not try again. ${noRoom
      ? 'Tell the user what the log says: the server had no room for them, so the list itself may be fine. The server tries again with the first command that comes two minutes or more after this one.'
      : 'Tell the user what the log says went wrong; they can correct the list of extra packages of the environment in Settings › Computer, and a corrected list is installed with the next command. The server tries the same list again only after an hour.'}`);
  }
  if (r.setup === 'failed') {
    Object.assign(st, { error: `The setup script of this environment stopped with exit code ${r.code}`, output: clipText(String(r.log || '').trim(), 8000), note: [whyReplaced(), blockedNote].filter(Boolean).join(' · '), done: true }); queue();
    return masked(`${leadNotes()}The command was not run, because the setup script of this sandbox environment failed with exit code ${r.code}.\n--- end of the setup log ---\n${clipText(String(r.log || ''), 6000)}${blocked.length ? `\n--- hosts that the network list of this environment refused ---\n${blocked.join('\n')}` : ''}\nThe sandbox itself works and your next commands will run, so you can look at what went wrong. The user can change the setup script or the network list of the environment in Settings › Computer, and restart the sandbox there to run the setup again.`);
  }
  const d = r.disk || null, killed = d ? d.killed : '', notes = [];
  if (replacedNote()) notes.push(replacedNote());
  if (allowedNote()) notes.push(allowedNote());
  if (before.gen && r.gen && before.gen !== r.gen) notes.push(`Note: this is a fresh sandbox. Files and programs from your earlier commands are gone${e && e.setup ? '; the setup script of the environment ran again' : ''}.`);
  // Only a workspace on disk keeps its files when its sandbox stops: one in memory comes back as a fresh sandbox (above).
  else if (before.up && r.up && before.up !== r.up) notes.push(`Note: the sandbox had stopped since your last command, and was started again: a restart of the server stops it, and so does a command that stops every process in it. Its files are kept, but programs and jobs that were running are gone${e && e.start ? '; the start script ran again' : ''}.`);
  if (killed) notes.push(`Note: the sandbox was stopped, with everything running in it, because ${killed === 'server' ? 'the disk of the server is nearly full' : `its workspace went over the disk limit of ${d.quotaMb} MB`}. The files are kept (${d.usedMb} MB now). Remove what is not needed before you write more.`);
  else if (d && d.quotaMb && d.usedMb > d.quotaMb) notes.push(`Note: the workspace holds ${d.usedMb} MB, more than its limit of ${d.quotaMb} MB. Remove files first: anything that makes it grow further is stopped.`);
  else if (d && d.quotaMb && d.usedMb > d.quotaMb * 0.85) notes.push(`Note: the workspace holds ${d.usedMb} of the ${d.quotaMb} MB it may use.`);
  // After a sweep for a kept command the start script waits for the next command that is asked about (runner/lib/run.js scriptsDue).
  if (r.swept) notes.push(`Note: the sandbox had run out of processes, so everything that was running in it was stopped${e && e.start ? (r.scriptsDue ? '; the start script of its environment runs again with the next command the user is asked about' : ' and the start script ran again') : ''}.`);
  // A command that did not stop when its time was up is killed too (timedOut then says so): that is not about memory.
  if (r.exit === 137 && !killed && !r.timedOut) notes.push('Note: exit code 137 means the program was killed, usually because it needed more memory than this sandbox has.');
  if (blocked.length) notes.push(`Note: the network list of this environment refused: ${blocked.join(', ')}. If one of these is needed, tell the user which, so they can add it to the environment in Settings › Computer.`);
  const said = (Array.isArray(r.notes) ? r.notes : []).map(n => String(n).slice(0, 500));        // what the server says went otherwise than asked
  said.forEach(n => notes.push('Note: ' + n));
  const about = fileNotes(all, known, sig, tooBig, [...unfetched.values()], grown, notedIn(chat, st));
  about.forEach(([toModel]) => notes.push(toModel));
  // The step shows what the command printed with the real values: under the mask it printed the placeholders it ran
  // with. A placeholder can stand for a sandbox secret that was written in the chat, so the secrets are hidden again.
  const shown = hideSecrets(unmaskText(chat, [r.stdout, r.stderr].filter(Boolean).join(r.stdout && r.stderr ? '\n' : '')), secrets);
  Object.assign(st, { output: clipText(shown, 8000), exit: r.exit, timedOut: r.timedOut, ms: r.ms, done: true,
    note: [whyReplaced(), lasting ? ranAllowed(lasting, e) : '', command !== asShown ? WITH_PLACEHOLDERS : '', r.cut ? CUT_OFF : '', killed ? `Stopped: ${killed === 'server' ? 'the disk of the server is nearly full' : `the workspace went over its limit of ${d.quotaMb} MB`}` : '', blockedNote, r.swept ? 'The sandbox was out of processes and was cleaned out' : '', ...said, ...about.map(([, shown]) => shown)].filter(Boolean).join(' · ') });
  keepFiles(msg, at, r);
  queue();
  return masked(`${notes.length ? notes.join('\n') + '\n' : ''}exit code: ${r.exit}${r.timedOut ? ' (stopped because it took too long)' : ''}\n--- stdout ---\n${clipText(r.stdout || '')}\n--- stderr ---\n${clipText(r.stderr || '', 8000)}${r.cut ? '\n[output was cut off]' : ''}${r.files && r.files.length ? `\n--- files in /workspace/out ---\n${r.files.map(f => `${f.path} (${f.size} bytes)`).join('\n')}` : ''}`);
}
// What a command printed, as it goes back to the service: under the privacy mask, read for names by the local model
// first, as a message is (features/mask.js readForNames): a command can print what is in a file the mask held back. While
// it reads, a step says so; after, what it masked and what it could not read. Without that reading the step st of the
// command says the latter.
// words: what the step says while it reads and once it has; a note written with a Skip has its own (skipAnswer).
const OUTPUT_WORDS = { reading: 'your local model looks for names in what the command printed', done: 'Looked for names in what the command printed' };
function maskOutput(chat, prov, msg, st, signal, queue, words = OUTPUT_WORDS) {
  const maskedNow = async t => {
    if (!maskOn(chat, prov)) return t;
    let rs = null;
    const say = what => { if (!rs) msg.steps.push(rs = { t: 'route', label: 'Masking private values', reason: '' }); rs.reason = what; queue(); };
    let note;
    try { note = await readForNames(chat, signal, { texts: [t], keep: false, say, reading: words.reading }); }
    catch (e) { if (!rs) say(''); heldStep(rs, e); queue(); throw e; }
    // That no local model looks for names, the step about the mask of the turn says once: not each command again.
    if (note === NO_NAMES) note = '';
    const before = maskCount(chat), out = maskText(chat, t), more = maskCount(chat) - before;
    if (rs) { Object.assign(rs, { label: words.done, reason: [more ? `${more} new` : '', note].filter(Boolean).join(', '), done: true }); queue(); }
    else if (note) { st.note = [st.note, `Privacy mask: ${note}`].filter(Boolean).join(' · '); queue(); }
    return out;
  };
  return t => inTurn(chat, () => maskedNow(t));
}
// What the model gets when the person chose Skip at the question before a command (sandboxAskEl), on a sandbox or a
// paired device. A note written with Skip and say why… (uiOf(st).note) stays with the step as written, its white space
// taken together and at most 300 characters (skipNote, which ui/steps.js shows and the chat keeps as it keeps the step's
// label), and goes to the model with the skip: under the privacy mask read for names first and masked, as what a command
// prints is, and a reading that fails holds the reply, so that the note never goes out unread. Nothing ran.
const SKIPPED = 'The user looked at this command and chose not to run it. Do not try the same thing in another way. Go on without it, or ask the user what they would like instead.';
const NOTE_WORDS = { reading: 'your local model looks for names in your note', done: 'Looked for names in your note' };
async function skipAnswer(chat, prov, msg, st, signal, queue) {
  const u = uiOf(st), note = String(u.note || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  delete u.note; delete u.noteDraft; delete u.noteField;
  Object.assign(st, { skipped: true, done: true, ...(note ? { skipNote: note } : {}) }); queue();
  if (!note) return SKIPPED;
  const sent = await maskOutput(chat, prov, msg, st, signal, queue, NOTE_WORDS)(note);
  return `The user looked at this command and chose not to run it, and wrote why or what to do instead: "${sent}". Go on as the user says.`;
}
/* ---- a command on a paired device ---- */
// The device decides whether anything runs (design device-control 2.1): the page asks it, and adds a question of its
// own only when the device's record says so (Ask in Sleutel too, never S.sandbox.approve, which every browser syncs).
// What a reply held back for the privacy mask, and how often a device did not answer, are kept per reply, in memory.
const DEVICE_HOLD = new WeakMap();       // reply -> { all: Send all of this reply, back: Set(device keys whose values were put back) }
const holdOf = msg => { let h = DEVICE_HOLD.get(msg); if (!h) DEVICE_HOLD.set(msg, h = { all: false, back: new Set() }); return h; };
const NO_ANSWER = new WeakMap();         // reply -> Map(device key -> questions nobody answered)
const noAnswers = (msg, key) => (NO_ANSWER.get(msg) || new Map()).get(key) || 0;
const noAnswer = (msg, key) => { if (!NO_ANSWER.has(msg)) NO_ANSWER.set(msg, new Map()); NO_ANSWER.get(msg).set(key, noAnswers(msg, key) + 1); };
// The shell a device's commands run in, as the device risk list reads it (paired/risk.js); its system's when it said none.
const shellOf = d => (d.report && typeof d.report.shell === 'string' && d.report.shell) || (d.os === 'windows' ? 'powershell' : d.os ? 'bash' : '');
// The first job of the model for a device in this browser says once what is kept of it (design 5.1), in the words of
// the pairing dialog: a device paired in another browser, or before this page said so, hears it too. The flag is this
// browser's own (S.pairedTold, a 'device' row of core/sync-rules.js): another browser says it once as well.
function toldKept(d) {
  if (!S.pairedTold || typeof S.pairedTold !== 'object' || Array.isArray(S.pairedTold)) S.pairedTold = {};
  if (S.pairedTold[d.id]) return;
  S.pairedTold[d.id] = 1; saveSettings();
  toast(KEPT);
}
async function onDevice(chat, prov, c, signal, queue, msg, at) {
  const st = c.st || {}, { key, offer } = at, i = offer.keys.indexOf(key), called = offer.names[i], named = offer.shown[i];
  // The command as the step shows it and as it runs: on the user's own device with the real values put back, as its
  // files hold the real values; what that can print is what the privacy mask holds back below (§5.2).
  const wrote = String(c.input.command || ''), command = unmaskText(chat, wrote), putBack = command !== wrote;
  // A device's steps always name it, also when it is the only computer: the person sees where it ran.
  Object.assign(st, { command, computer: key, computerName: named });
  queue();
  if (!command.trim()) { st.error = 'Empty command'; st.done = true; return 'The command was empty.'; }
  const pin = pinOf(chat, offer.keys); if (pin) Object.assign(chat, pin);
  const said = w => { Object.assign(st, { label: w.label, error: w.error, done: true }); delete st.deviceAsks; queue(); return w.text; };
  const words = { name: called, shown: named, at: atText };
  if (deviceState(key) === 'unknown') await ensureDevices();
  // Still not known: the server did not say which devices this account has, so nothing is sent on a guess.
  if (deviceState(key) === 'unknown') return said({ label: `Command not run on “${named}”`, error: 'Sleutel could not reach the list of your paired devices',
    text: `Not done: Sleutel could not reach the list of the user's paired devices, so nothing was sent to “${called}”. Try again in a moment.` });
  const d = deviceById(key);
  if (!d || deviceState(key) === 'unpaired') return said(refusalOf({ status: 'refused', reason: 'unpaired' }, words));
  if (d.state === 'cloned') return said(refusalOf({ status: 'refused', reason: 'cloned' }, words));
  // Twice nobody answered in this reply: the device is asked nothing more in it (§2.4).
  if (noAnswers(msg, key) >= 2) return said({ label: `No answer on “${named}”`, error: 'Not sent: nobody answered there twice in this reply',
    text: `Not sent: the device “${called}” did not answer twice in this reply, so Sleutel asks it nothing more now. Tell the user.` });
  // Ask in Sleutel too (§2.5): the page's question comes on top of the device's, with the device risk list for risky.
  // The reach question (§2.6) is asked in every mode and after Run all, as for a sandbox: the chat read the output of a
  // sandbox or of another device, and what came from there could act on this one.
  const crossing = askReach(chat, at), mode = ['risky', 'always'].includes(d.pageAsks) ? d.pageAsks : 'never';
  const risk = mode === 'risky' || crossing ? deviceRiskOf(command, shellOf(d)) : '';
  const why = crossing ? crossing.text + (risk ? `; it also ${risk}` : '') : mode === 'always' ? true : risk;
  if (why && (crossing || !allowed(msg, key))) {
    Object.assign(uiOf(st), { placeholders: false, allOn: offer.several ? named : '', device: d.id, prov });
    st.ask = why;
    const answer = await answerOf(chat, st, signal, queue);
    if (answer === 'all') allow(msg, key);
    if (answer === 'skip') return skipAnswer(chat, prov, msg, st, signal, queue);
    if (crossing) { const was = at.reach.ok.get(key) || new Set(); crossing.from.forEach(a => was.add(a)); at.reach.ok.set(key, was); }
    queue();
  }
  // The job. While the device asks, the step says so and the chat waits for an OK as for a question of the page.
  const service = (PROVIDERS[prov === undefined ? S.provider : prov] || {}).name || '';
  const job = { do: 'run', command, timeout: Math.min(90, Math.max(1, Math.round(+c.input.timeout_seconds) || 60)) };
  let r, waiting = false;
  const onState = state => {
    const asks = state === 'asking';
    if (asks && !waiting) { waiting = true; waitOn(chat.id); renderList(); notifyWaiting(chat.id); }
    if (!asks && waiting) { waiting = false; waitOff(chat.id); renderList(); }
    if (asks) Object.assign(st, { label: `Waiting for your OK on “${named}”`, deviceAsks: true }); else { delete st.label; delete st.deviceAsks; }
    queue();
  };
  toldKept(d);
  try {
    // The job says what the chat has read from outside this device (§2.6), so that the device asks under a standing grant.
    r = await actOnDevice(d, { chat: { id: chat.id, title: chat.private ? '' : chat.title || '', private: !!chat.private }, from: 'model', to: service, tainted: tainted(chat, key), job }, signal, onState);
  } catch (e) {
    delete st.label; delete st.deviceAsks;
    // Stopped once the device had it: it may have run in part, and the step says the command was stopped there.
    if (e.name === 'AbortError') { if (e.started) st.stopped = true; throw e; }
    // Its answer was lost on the way back (paired/run.js: cut off, or a page in the place of the server's once the job
    // was known): the device may have run it, in part or to its end. It counts as such above the steps (ui/step-lines.js),
    // Retry says its commands run again (ui/message-parts.js reads stopped), and the model is told to look first.
    if (e.lost) {
      Object.assign(st, { error: `Sleutel lost the answer of “${named}”, so this command may have run`, stopped: true, lost: true, done: true }); queue();
      return `Sleutel did not get the answer of the device “${called}” (${e.message}): the command may have run, in part or to its end, or not at all. Check what it did before you run it again.`;
    }
    // A sign-in to this site that ran out: nothing reached the server, and every command would be refused the same way.
    if (e.auth) return said({ label: `Not sent to “${named}”`, error: SIGNED_OUT_ELSEWHERE, text: SIGNED_OUT_DEVICE(called) });
    return said({ label: `Command failed on “${named}”`, error: `Sleutel could not send it: ${e.message}`, text: `Not done: Sleutel could not send the command to the device “${called}”: ${e.message}. Try again in a moment.` });
  } finally { if (waiting) { waitOff(chat.id); renderList(); } }
  delete st.label; delete st.deviceAsks;
  if (r.status === 'timeout') noAnswer(msg, key);
  if (r.status === 'stopped' && signal.aborted) { st.stopped = true; throw aborted(); }
  // What the system of the device said when it refused (refused-by-os) is the device's own text, as an output is: every
  // saved secret hidden, and under the privacy mask read and masked before it goes to the service. The step shows the
  // real words: it is the person's own page.
  if (r.words) r = { ...r, words: hideSecrets(r.words, allSecrets()) };
  const no = refusalOf(r, words);
  // Stopped on the device, or its client ended while it ran: it had started, so the line above the steps counts it as
  // stopped (ui/step-lines.js), not as one that could not run.
  if (no && (r.status === 'stopped' || r.reason === 'restarted')) st.stopped = true;
  if (no) { const text = said(no); return r.words && maskOn(chat, prov) ? maskOutput(chat, prov, msg, st, signal, queue)(text) : text; }
  // It ran: the step shows what it printed with the real values, and every saved secret hidden (hideRun does that for
  // a sandbox); the model gets it through the privacy mask.
  const out = outputOf(r, words), secrets = allSecrets(), shownText = hideSecrets(out.text, secrets);
  at.round.got.add(key);               // what the device printed is read: later rounds count it (askReach, carriesOut)
  Object.assign(st, { output: shownText.length > 8000 ? shownText.slice(0, 4400) + `\n… [${shownText.length - 8000} characters left out] …\n` + shownText.slice(-3200) : shownText,
    exit: out.exit, timedOut: out.timedOut, ms: out.ms, note: out.note });
  const toModel = hideSecrets(out.model, secrets);
  if (!maskOn(chat, prov)) { st.done = true; queue(); return toModel; }
  // Under the privacy mask, what the mask cannot vouch for waits for Send (§5.2): the output of a command whose
  // placeholders were put back, and every later output of that device in this reply; and output that looks encoded or
  // is not all text.
  const hold = holdOf(msg);
  if (putBack) hold.back.add(key);
  const doubt = hold.back.has(key) ? 'putBack' : looksEncoded(out.text) || out.binary ? 'encoded' : '';
  if (doubt && !hold.all) {
    Object.assign(uiOf(st), { hold: doubt, service: service || 'the service' });
    st.label = `Ran a command on “${named}”`; st.ask = 'hold';
    let answer;
    try { answer = await answerOf(chat, st, signal, queue); } finally { delete st.label; uiOf(st).hold = ''; }
    if (answer === 'all') hold.all = true;
    if (answer === 'no') { Object.assign(st, { done: true, note: [st.note, `Not sent to ${service || 'the service'}: you chose not to send it`].filter(Boolean).join(' · ') }); queue(); return HOLD_WORDS.kept; }
  }
  st.done = true; queue();
  return maskOutput(chat, prov, msg, st, signal, queue)(toModel);
}
/* ---- the screen of a paired device (design device-control 1.7, 2.3, 4.3-4.6, 5.3; build step P5) ---- */
// The device decides whether a screenshot is taken or a click is done (it asks there, as its terms say); the page sends
// one batch job for the consecutive screen calls of a round and hands each call its part of the result. What it keeps
// per reply, in memory: how many screenshots it took (the cap), how much of pictures it sent (the budget,
// paired/actions.js PICTURES_MAX), whether Send all screenshots of this reply was chosen; per chat and device: the size of
// the last screenshot, in whose pixels the next coordinates are (the job's space).
const SHOTS = new WeakMap();             // reply -> { n: screenshots taken, sent: base64 characters of pictures sent, full, all }
const shotsOf = msg => { let h = SHOTS.get(msg); if (!h) SHOTS.set(msg, h = { n: 0, sent: 0, full: false, all: false }); return h; };
const SPACE = new Map();                 // chat id | device key -> [w, h] of its last screenshot
const SPACE_MAX = 50;
const spaceKey = (chat, key) => `${chat.id}|${key}`;
const keepSpace = (chat, key, px) => { SPACE.delete(spaceKey(chat, key)); SPACE.set(spaceKey(chat, key), px); if (SPACE.size > SPACE_MAX) SPACE.delete(SPACE.keys().next().value); };
// The picture a step shows, held as a blob: address (a short text: drawing the steps anew never copies the picture's
// bytes as a data: text, and compares nothing long). Its address is given back once its step is gone from memory.
const PICTURE_URLS = typeof FinalizationRegistry === 'function' ? new FinalizationRegistry(url => URL.revokeObjectURL(url)) : null;
function showPicture(st, blob, pic) {
  const u = uiOf(st), url = URL.createObjectURL(blob);
  if (u.picture && u.picture.startsWith('blob:')) URL.revokeObjectURL(u.picture);
  if (PICTURE_URLS) PICTURE_URLS.register(st, url);
  // Its size goes with it, so that its box has that size before the picture is decoded (ui/steps.js drawScreen): the
  // reply kept at its end keeps a question under the picture in view.
  Object.assign(u, { picture: url, size: [pic.w, pic.h] });
}
// What a step of the job is, as it goes to the device: typed text with the real values of the privacy mask's
// placeholders put back, as a command's (the device's files and apps hold the real values; §5.2), and nothing of the
// page's own (its kind).
const jobStep = (chat, n) => n.action === 'type' ? { ...n, text: unmaskText(chat, n.text) } : n;
// A call of the screen that names a computer (input.computer) goes to the screen of the reply only when it names that
// one (design 7.7: by its name, never by a guess): another computer of the reply runs commands only, and a name of no
// computer runs nothing. Gives null, or the words for the model and the line under the step.
function elsewhere(chat, offer, key, input) {
  const asked = input && typeof input.computer === 'string' && input.computer ? input.computer : null;
  if (asked === null) return null;
  const k = computerFor(chat, offer, asked), at = offer.keys.indexOf(key), shown = unmaskText(chat, asked);
  if (k === key) return null;
  return k === null
    ? { text: `Not done: there is no computer called “${asked}” for this message; the screen tool uses the screen of “${offer.names[at]}”. Nothing was done.`, line: `The call named “${shown}”, which is no computer of this message` }
    : { text: `Not done: in this reply only the screen of “${offer.names[at]}” is used; “${asked}” runs commands only (run_command). Nothing was done.`, line: `The call named “${shown}”: only the screen of “${offer.shown[at]}” is used in this reply` };
}
async function onScreen(chat, prov, cs, signal, queue, msg, at) {
  const { key, offer } = at, i = offer.keys.indexOf(key), called = offer.names[i], named = offer.shown[i], toolset = !!(offer.screen && offer.screen.toolset);
  const sts = cs.map(c => asScreen(c.st || (c.st = {}), offer)), steps = cs.map(c => normalize(c)), results = new Array(cs.length);
  const service = (PROVIDERS[prov === undefined ? S.provider : prov] || {}).name || '', p = prov === undefined ? S.provider : prov;
  // Each step says what it is from the start: the action, where, how many characters (never what is typed).
  sts.forEach((st, k) => {
    const n = steps[k];
    Object.assign(st, { act: n && n.action ? n.action : String(cs[k].name || ''), done: false, label: `Using the screen of “${named}”`, sub: n && !n.error ? describe(n, { name: named }).sub : '' });
  });
  queue();
  // A step ends with what it came to: its label, the line under it when it failed, and what the model gets (a text, or
  // { text, images, error }: formats/shared.js).
  const end = (k, o) => {
    const st = sts[k];
    Object.assign(st, { label: o.label, done: true }); delete st.deviceAsks;
    if (o.stopped) st.stopped = true;
    if (o.lost) st.lost = true;
    if (o.error) st.error = o.line || 'Not done'; else delete st.error;
    if (o.note) st.note = [st.note, o.note].filter(Boolean).join(' · ');
    results[k] = o.error ? { text: o.text, error: true } : o.picture ? { text: o.text, images: [{ ...o.picture, of: called }] } : o.text;
  };
  const later = from => { for (let k = from; k < cs.length; k++) if (results[k] === undefined) end(k, { text: toolset ? LATER.toolset : LATER.screen, error: true, label: `Not done on “${named}”`, line: 'An earlier action of this turn did not go through' }); };
  const fail = (k, text, label = `Not done on “${named}”`, line = text.replace(/^Not done: /, '')) => { end(k, { text, error: true, label, line }); at.round.screenBroke = true; later(k + 1); };
  const finish = () => { queue(); return results; };
  // The calls of a turn run in order, and none after one that failed (design 4.4): the toolset's rule, kept for the
  // screen tool as well, also across the batches a command between them made.
  if (at.round.screenBroke) { later(0); return finish(); }
  // What the page refuses itself, before the device sees anything: a call that is no action, one that names another
  // computer, a point outside the last screenshot, a screenshot past the cap or once the pictures of the reply reached
  // their most.
  const space = SPACE.get(spaceKey(chat, key)), shots = shotsOf(msg), cap = offer.screen.cap || SHOTS_MAX, send = [];
  let looks = 0;
  for (let k = 0; k < cs.length; k++) {
    const n = steps[k], look = !!n && (n.action === 'screenshot' || n.action === 'zoom'), other = n && !n.error ? elsewhere(chat, offer, key, cs[k].input) : null;
    if (other) { fail(k, other.text, undefined, other.line); break; }
    const why = !n ? 'Not done: this is no action of the screen tool.' : n.error ? n.error : outside(n, space) || (look && shots.n + looks >= cap ? capText(cap) : look && shots.full ? fullText : '');
    if (why) { fail(k, why); break; }
    if (look) looks++;
    send.push(k);
  }
  if (!send.length) return finish();
  const all = (o, from = 0) => { end(send[from], o); at.round.screenBroke = true; later(0); return finish(); };
  if (deviceState(key) === 'unknown') await ensureDevices();
  if (deviceState(key) === 'unknown') return all({ label: `Not done on “${named}”`, line: 'Sleutel could not reach the list of your paired devices', error: true,
    text: `Not done: Sleutel could not reach the list of the user's paired devices, so nothing was sent to “${called}”. Try again in a moment.` });
  const d = deviceById(key), words = { name: called, shown: named, at: atText };
  const refused = r => { const no = refusalOf(r, words); return { label: no.label, line: no.error, text: no.text, error: true }; };
  if (!d || deviceState(key) === 'unpaired') return all(refused({ status: 'refused', reason: 'unpaired' }));
  if (d.state === 'cloned') return all(refused({ status: 'refused', reason: 'cloned' }));
  if (noAnswers(msg, key) >= 2) return all({ label: `No answer on “${named}”`, line: 'Not sent: nobody answered there twice in this reply', error: true,
    text: `Not sent: the device “${called}” did not answer twice in this reply, so Sleutel asks it nothing more now. Tell the user.` });
  const pin = pinOf(chat, offer.keys); if (pin) Object.assign(chat, pin);
  // The page's questions on top of the device's (§2.5, §2.6), once for the actions of this turn, under the first of
  // their steps, before the device sees anything: Ask in Sleutel too set to Before every command and action, and the
  // reach question in every mode and after Run all. Before risky commands reads the device risk list of commands
  // (paired/risk.js), which says nothing about clicks and typing: it adds no question here. The page never answers the
  // device's own question: Run only lets the job go to the device, which asks as its terms say. Run all under a command
  // of this device does not cover these: it said commands (ACTS).
  const crossing = askReach(chat, at), why = crossing ? crossing.text : d.pageAsks === 'always' ? true : '';
  if (why && (crossing || !allowed(msg, key + ACTS))) {
    const first = sts[send[0]];
    Object.assign(uiOf(first), { allOn: offer.several ? named : '', device: d.id, acts: send.map(k => describe(jobStep(chat, steps[k]), { name: named }).ask) });
    // Every step of the batch says that the page wants to, while nothing of it went to the device yet.
    for (const k of send) sts[k].label = `Wants to use the screen of “${named}”`;
    first.ask = why;
    const answer = await answerOf(chat, first, signal, queue);
    if (answer === 'all') { allow(msg, key); allow(msg, key + ACTS); }
    // Skip: every action of the batch is the person's skip, as its row and the line above the steps say; the model hears
    // it once, at the first, and for the others what the toolset's rule says of the actions after one that failed.
    if (answer === 'skip') {
      for (const k of send) sts[k].skipped = true;
      for (const k of send.slice(1)) end(k, { label: `Skipped on “${named}”`, line: 'You chose not to do these actions', error: true, text: toolset ? LATER.toolset : LATER.screen });
      return all({ label: `Skipped on “${named}”`, line: 'You chose not to do these actions', error: true,
        text: `The user looked at ${send.length > 1 ? 'these actions' : 'this action'} on “${called}” and chose not to do ${send.length > 1 ? 'them' : 'it'}. Do not try the same thing in another way. Go on without it, or ask the user what they would like instead.` });
    }
    for (const k of send) sts[k].label = `Using the screen of “${named}”`;
    if (crossing) { const was = at.reach.ok.get(key) || new Set(); crossing.from.forEach(a => was.add(a)); at.reach.ok.set(key, was); }
    queue();
  }
  // Typing with the real values put back makes later output of this device wait for Send under the mask (§5.2).
  if (maskOn(chat, p) && send.some(k => steps[k].action === 'type' && unmaskText(chat, steps[k].text) !== steps[k].text)) holdOf(msg).back.add(key);
  const job = jobOf(send.map(k => jobStep(chat, steps[k])), space);
  let r, waiting = false;
  const onState = state => {
    const asks = state === 'asking';
    if (asks && !waiting) { waiting = true; waitOn(chat.id); renderList(); notifyWaiting(chat.id); }
    if (!asks && waiting) { waiting = false; waitOff(chat.id); renderList(); }
    for (const k of send) { if (asks) Object.assign(sts[k], { label: `Waiting for your OK on “${named}”`, deviceAsks: true }); else { sts[k].label = `Using the screen of “${named}”`; delete sts[k].deviceAsks; } }
    queue();
  };
  toldKept(d);
  try {
    r = await actOnDevice(d, { chat: { id: chat.id, title: chat.private ? '' : chat.title || '', private: !!chat.private }, from: 'model', to: service, tainted: tainted(chat, key), job }, signal, onState);
  } catch (e) {
    for (const k of send) { delete sts[k].deviceAsks; sts[k].label = `Using the screen of “${named}”`; }
    // Stopped once the device had it: it may have done part of it, and the steps say they were stopped there.
    if (e.name === 'AbortError') { if (e.started) send.forEach(k => { sts[k].stopped = true; }); queue(); throw e; }
    // Its answer was lost on the way back (paired/run.js): the device may have done these actions, in part or all. Every
    // step says so (stopped and lost: the line above the steps and Retry read them), and the model is told to look first.
    if (e.lost) {
      const text = `Sleutel did not get the answer of the device “${called}” (${e.message}): these actions may have been done, in part or all, or not at all. Take a screenshot to see where things are before you do anything again.`;
      for (const k of send) end(k, { label: `Answer lost from “${named}”`, line: 'Sleutel lost the answer of the device, so these actions may have been done', error: true, stopped: true, lost: true, text });
      at.round.screenBroke = true; later(0);
      return finish();
    }
    if (e.auth) return all({ label: `Not sent to “${named}”`, line: SIGNED_OUT_ELSEWHERE, error: true, text: SIGNED_OUT_DEVICE(called) });
    return all({ label: `Not done on “${named}”`, line: `Sleutel could not send it: ${e.message}`, error: true, text: `Not done: Sleutel could not send this to the device “${called}”: ${e.message}. Try again in a moment.` });
  } finally { if (waiting) { waitOff(chat.id); renderList(); } }
  if (r && r.status === 'stopped' && signal.aborted) { send.forEach(k => { sts[k].stopped = true; }); throw aborted(); }
  const masked = maskOn(chat, p), secrets = allSecrets();
  // The line under a step that carries the device's own words has every saved secret hidden, as a command's refused-by-os
  // words have (the step shows it, and the chat keeps it); what the model gets is hidden below, and masked.
  const outcomes = screenOutcomes(send.map(k => steps[k]), r, { name: called, shown: named, toolset, at: atText })
    .map(o => o.words && o.line ? { ...o, line: hideSecrets(o.line, secrets) } : o);
  if (outcomes.some(o => o.timeout)) noAnswer(msg, key);
  // The device did the whole batch before the page reads it: a picture that is not sent is no error, so that the steps
  // after it keep what they came to (an error would have Claude's toolset told that they were not executed).
  const notSent = (k, o, text, note) => end(k, { ...o, picture: null, label: `No picture from “${named}”`, note, text: `${text} The other actions of this turn went as their results say.` });
  for (let j = 0; j < send.length; j++) {
    const k = send[j], st = sts[k];
    let o = outcomes[j];
    // What the device said in words of its own (an app's name, what the OS said) is hidden of saved secrets and, under
    // the privacy mask, read and masked as an output is before it goes to the service.
    // When that reading ends the reply (a Stop, or the mask holds the words because the local model failed), the device
    // has had the batch all the same: this step and the ones after it keep what they came to (a step it stopped says
    // Stopped), so that the line above the steps and Retry say what happened there, before the reply ends.
    if (o.words) {
      const text = hideSecrets(o.text, secrets);
      try { o = { ...o, text: masked ? await maskOutput(chat, prov, msg, st, signal, queue)(text) : text }; }
      catch (e) { for (let i = j; i < send.length; i++) end(send[i], outcomes[i]); queue(); throw e; }
    }
    if (o.picture) {
      // Claude takes a screenshot only as it is (chat/vision.js pictureFits); the device fits it, so one too large is
      // the device's fault, said as such instead of a request the service would refuse.
      if (!pictureFits(p, o.picture.w, o.picture.h)) { notSent(k, o, `Not sent: the screenshot from “${called}” is ${o.picture.w}×${o.picture.h}, larger than this model takes. Tell the user that the Sleutel client sent a screenshot that is too large.`, 'Not sent: the screenshot was larger than this model takes'); continue; }
      const small = await smallerPicture(o.picture);
      o = { ...o, picture: small.pic };
      // What every round sends again stays under the size of a request: past it this one is not sent, and the next ones
      // are refused before the device takes them.
      if (shots.sent + o.picture.data.length > PICTURES_MAX) { shots.full = true; end(k, { ...o, picture: null, label: `No picture from “${named}”`, note: `Not sent: the screenshots of this reply reached ${PICTURES_MAX / 1e6} MB`, text: pastText(called) }); continue; }
      shots.n++;
      showPicture(st, small.blob, o.picture);
      // The size of every picture stays on its step, so that a step drawn without its picture (after a reload) says
      // which it was; only a screenshot's is the space of the next coordinates.
      st.px = o.px || [o.picture.w, o.picture.h];
      if (o.px) keepSpace(chat, key, o.px);
      // Under the privacy mask every picture waits for Send (design 5.3): the mask cannot read it.
      if (masked && !shots.all) {
        Object.assign(uiOf(st), { hold: 'screen', service: service || 'the service' });
        st.label = o.label; st.ask = 'hold';
        let answer;
        try { answer = await answerOf(chat, st, signal, queue); } catch (e) {
          // Stopped while it waits: the device did this step and the ones after it, which say what they came to; this
          // picture was not sent.
          if (e.name === 'AbortError') for (let j2 = j; j2 < send.length; j2++) end(send[j2], j2 === j ? { ...o, picture: null, note: `Not sent to ${service || 'the service'}: the reply was stopped first` } : outcomes[j2]);
          throw e;
        } finally { uiOf(st).hold = ''; }
        if (answer === 'all') shots.all = true;
        if (answer === 'no') { end(k, { ...o, picture: null, text: SHOT_WORDS.kept, note: SHOT_WORDS.note(service || 'the service') }); continue; }
      }
      shots.sent += o.picture.data.length;
      at.round.got.add(key);           // the chat read the screen of this device: later rounds count it (askReach, carriesOut)
    } else if (!o.error) at.round.got.add(key);
    // A step that failed ends the turn: the steps after it come back as not done (screenOutcomes says which words).
    end(k, o);
    if (o.error) at.round.screenBroke = true;
  }
  later(0);
  return finish();
}
/* ---- the files of a paired device (design device-control 2.2, 4.6, 5.2; build step P11) ---- */
// The device decides whether a file is listed, read or written (it asks there, as its terms say, and never reaches
// outside the folders the person chose there); the page sends the device_files calls of a round as one job (at most 20,
// each job within the relay's size) and hands each call the answer for its file. Run all under the page's question of a
// turn covers the files of that device for the rest of the reply, kept as the key with FILES after it.
const FILES = '\u0000files';
// The device a call of device_files goes to: the one it names (by name as the model knows it), else the main computer
// when it offers its files, else the one device of the reply that does. null: none does, or it named none of them.
function filesKeyFor(chat, offer, asked) {
  const files = offer.files || [];
  if (asked == null || asked === '') return files.includes(offer.main) ? offer.main : files.length === 1 ? files[0] : null;
  const k = computerFor(chat, offer, asked);
  return k && files.includes(k) ? k : null;
}
// The step of a call of the files (formats/shared.js makes it so when the name is known in time), on its device.
function asFiles(st, offer, key) {
  if (st.t !== 'files') st.t = 'files';
  delete st.command;
  if (offer && key) Object.assign(st, { computer: key, computerName: offer.shown[offer.keys.indexOf(key)] });
  return st;
}
function noFiles(chat, offer, c, queue) {
  const st = asFiles(c.st || {}), asked = c.input && typeof c.input.computer === 'string' ? c.input.computer : '';
  const named = (offer.files || []).map(k => `“${offer.names[offer.keys.indexOf(k)]}”`).join(', ');
  const text = !named ? 'Not done: no device offers its files in this reply.'
    : asked ? `Not done: “${asked}” is no device whose files this reply offers. Use one of: ${named}.` : `Not done: name the device in computer, one of: ${named}.`;
  Object.assign(st, { label: 'Not done', error: asked ? `No device called “${unmaskText(chat, asked)}” offers its files here` : 'The call named no device', done: true }); queue();
  return text;
}
// The files attached to the chat by name, as a write takes one (features/python.js runFiles gives them as the sandbox
// gets them; under the privacy mask only what the mask lets go): { data: base64 }, or { tooLarge } past what one job
// can carry, or null. Their bytes are read once, when a write names them.
async function attachedOf(chat, masked, names, signal) {
  const out = new Map();
  if (!names.length) return out;
  const all = runFiles(chat, masked);
  for (const n of names) {
    const f = all.find(x => x.name === n || x.raw === n);
    if (!f) continue;
    if (f.size > ACT_MAX) { out.set(n, { tooLarge: true }); continue; }
    const bytes = f.bytes || (typeof f.load === 'function' ? await f.load(signal) : null);
    if (bytes) out.set(n, bytes.length > ACT_MAX ? { tooLarge: true } : { data: bytesToB64(bytes) });
  }
  return out;
}
async function onFiles(chat, prov, cs, signal, queue, msg, at) {
  const { key, offer } = at, called = offer.names[offer.keys.indexOf(key)], named = offer.shown[offer.keys.indexOf(key)];
  const p = prov === undefined ? S.provider : prov, masked = maskOn(chat, p), service = (PROVIDERS[p] || {}).name || '';
  const sts = cs.map(c => asFiles(c.st || (c.st = {}), offer, key)), results = new Array(cs.length), words = { name: called, shown: named, act: 'files', at: atText };
  const end = (k, o) => {
    const st = sts[k];
    Object.assign(st, { label: o.label, done: true }); delete st.deviceAsks;
    if (o.error) st.error = o.line || 'Not done'; else delete st.error;
    for (const f of ['stopped', 'lost', 'skipped']) if (o[f]) st[f] = true;
    if (o.note) st.note = [st.note, o.note].filter(Boolean).join(' · ');
    results[k] = o.text;
  };
  const d = deviceById(key), real = t => unmaskText(chat, t);
  // Each call as the file of a job, with the real values of the privacy mask's placeholders (the device holds the real
  // files), or refused here with words: an action of three, a folder the device chose, a write of text or of an attached
  // file that one job can carry.
  const names = cs.map(c => c.input && c.input.action === 'write' && typeof c.input.attachment === 'string' ? real(c.input.attachment.trim()) : '').filter(Boolean);
  const att = await attachedOf(chat, masked, names, signal);
  const items = cs.map((c, k) => {
    const it = itemOf(c.input, { folders: foldersOf(d), attached: n => att.get(n) || null, unmask: real, name: called });
    // The model's words name the folder as the page read it, with the real values of the mask put back: masked again.
    if (it.error) { end(k, { text: masked ? maskText(chat, it.error) : it.error, label: `Not done on “${named}”`, line: it.error.replace(/^Not done: /, ''), error: true }); return null; }
    const dsc = describeItem(it, { name: named });
    Object.assign(sts[k], { op: it.op, folder: it.folder, path: it.path, label: dsc.working, sub: dsc.sub, done: false });
    return it;
  });
  queue();
  const send = items.flatMap((it, k) => (it ? [k] : []));
  if (!send.length) return results;
  const all = o => { for (const k of send) end(k, o); queue(); return results; };
  if (deviceState(key) === 'unknown') await ensureDevices();
  if (deviceState(key) === 'unknown') return all({ label: `Not done on “${named}”`, line: 'Sleutel could not reach the list of your paired devices', error: true,
    text: `Not done: Sleutel could not reach the list of the user's paired devices, so nothing was sent to “${called}”. Try again in a moment.` });
  const refused = r => { const no = refusalOf(r, words); return { label: no.label.replace(/^Command (?:failed|not run) on/, 'Not done on'), line: no.error, text: no.text.replace(/\bthis command\b/g, 'this'), error: true }; };
  if (!d || deviceState(key) === 'unpaired') return all(refused({ status: 'refused', reason: 'unpaired' }));
  if (d.state === 'cloned') return all(refused({ status: 'refused', reason: 'cloned' }));
  if (noAnswers(msg, key) >= 2) return all({ label: `No answer on “${named}”`, line: 'Not sent: nobody answered there twice in this reply', error: true,
    text: `Not sent: the device “${called}” did not answer twice in this reply, so Sleutel asks it nothing more now. Tell the user.` });
  const pin = pinOf(chat, offer.keys); if (pin) Object.assign(chat, pin);
  // The page's questions on top of the device's (§2.5, §2.6), once for the files of this turn, under the first of them:
  // Before every command and action, and the reach question in every mode and after Run all.
  const crossing = askReach(chat, at), why = crossing ? crossing.text : d.pageAsks === 'always' ? true : '';
  if (why && (crossing || !allowed(msg, key + FILES))) {
    const first = sts[send[0]];
    Object.assign(uiOf(first), { allOn: offer.several ? named : '', device: d.id, acts: send.map(k => describeItem(items[k]).ask) });
    for (const k of send) sts[k].label = `Wants to use the files of “${named}”`;
    first.ask = why;
    const answer = await answerOf(chat, first, signal, queue);
    if (answer === 'all') allow(msg, key + FILES);
    if (answer === 'skip') return all({ label: `Skipped on “${named}”`, line: 'You chose not to do this', error: true, skipped: true,
      text: `The user looked at this on “${called}” and chose not to do it. Do not try the same thing in another way. Go on without it, or ask the user what they would like instead.` });
    for (const k of send) sts[k].label = describeItem(items[k], { name: named }).working;
    if (crossing) { const was = at.reach.ok.get(key) || new Set(); crossing.from.forEach(a => was.add(a)); at.reach.ok.set(key, was); }
    queue();
  }
  // A write too large for one job is refused in words; the others go in jobs of at most 20 within the relay's size.
  const { jobs, too } = jobsOf(send.map(k => items[k]));
  for (const j of too) end(send[j], { text: tooLargeText, label: `Not done on “${named}”`, line: 'Too large to send to the device in one job', error: true });
  // A path or a text whose placeholders were put back makes later text of this device wait for Send under the mask (§5.2).
  const hold = holdOf(msg);
  if (masked && send.some(k => { const i = cs[k].input || {}; return ['folder', 'path', 'text', 'attachment'].some(f => typeof i[f] === 'string' && real(i[f]) !== i[f]); })) hold.back.add(key);
  toldKept(d);
  for (const group of jobs) {
    const ks = group.map(j => send[j]);
    let r, waiting = false;
    const onState = state => {
      const asks = state === 'asking';
      if (asks && !waiting) { waiting = true; waitOn(chat.id); renderList(); notifyWaiting(chat.id); }
      if (!asks && waiting) { waiting = false; waitOff(chat.id); renderList(); }
      for (const k of ks) { if (asks) Object.assign(sts[k], { label: `Waiting for your OK on “${named}”`, deviceAsks: true }); else { sts[k].label = describeItem(items[k], { name: named }).working; delete sts[k].deviceAsks; } }
      queue();
    };
    try {
      r = await actOnDevice(d, { chat: { id: chat.id, title: chat.private ? '' : chat.title || '', private: !!chat.private }, from: 'model', to: service, tainted: tainted(chat, key), job: filesJob(ks.map(k => items[k])) }, signal, onState);
    } catch (e) {
      for (const k of ks) { delete sts[k].deviceAsks; sts[k].label = describeItem(items[k], { name: named }).working; }
      if (e.name === 'AbortError') { if (e.started) ks.forEach(k => { sts[k].stopped = true; }); queue(); throw e; }
      if (e.lost) {
        for (const k of ks) end(k, { label: `Answer lost from “${named}”`, line: 'Sleutel lost the answer of the device, so this may have been done', error: true, stopped: true, lost: true,
          text: `Sleutel did not get the answer of the device “${called}” (${e.message}): this may have been done, or not at all. List the folder to see before you write again.` });
        continue;
      }
      if (e.auth) { for (const k of ks) end(k, { label: `Not sent to “${named}”`, line: SIGNED_OUT_ELSEWHERE, error: true, text: SIGNED_OUT_DEVICE(called) }); continue; }
      for (const k of ks) end(k, { label: `Not done on “${named}”`, line: `Sleutel could not send it: ${e.message}`, error: true, text: `Not done: Sleutel could not send this to the device “${called}”: ${e.message}. Try again in a moment.` });
      continue;
    } finally { if (waiting) { waitOff(chat.id); renderList(); } }
    if (r && r.status === 'stopped' && signal.aborted) { ks.forEach(k => { sts[k].stopped = true; }); throw aborted(); }
    if (r.status === 'timeout') noAnswer(msg, key);
    // The job was not done as a whole (not allowed, no answer, Files off, paused, offline): each file says so.
    if (!Array.isArray(r.files)) { const no = refused(r); for (const k of ks) end(k, { ...no, ...(r.status === 'stopped' ? { stopped: true } : {}) }); queue(); continue; }
    const secrets = allSecrets();
    for (let j = 0; j < ks.length; j++) {
      const k = ks[j], st = sts[k], o = fileOutcome(r.files[j], items[k], { name: called, shown: named });
      if (o.out) keepOut(msg, key, named, o.out);
      // What came back is the device's data (a listing, a file's text): the step shows it with every saved secret hidden,
      // later rounds count it as read from the device (askReach, carriesOut), and it taints other devices' jobs.
      if (o.read) { at.round.got.add(key); st.read = true; const shownText = hideSecrets(o.output || '', secrets); st.output = shownText.length > 8000 ? shownText.slice(0, 4400) + `\n… [${shownText.length - 8000} characters left out] …\n` + shownText.slice(-3200) : shownText; }
      let text = hideSecrets(o.text, secrets);
      if (masked && (o.read || o.words)) {
        // Under the privacy mask what the mask cannot vouch for waits for Send (§5.2), as a command's output does: every
        // later text of a device whose values were put back, and a file that looks encoded.
        const doubt = !o.read ? '' : hold.back.has(key) ? 'filesBack' : looksEncoded(o.output || '') ? 'filesEncoded' : '';
        if (doubt && !hold.all) {
          Object.assign(uiOf(st), { hold: doubt, service: service || 'the service' });
          st.ask = 'hold';
          let answer;
          try { answer = await answerOf(chat, st, signal, queue); } finally { uiOf(st).hold = ''; }
          if (answer === 'all') hold.all = true;
          if (answer === 'no') { end(k, { ...o, text: HOLD_WORDS.filesKept, note: `Not sent to ${service || 'the service'}: you chose not to send it` }); continue; }
        }
        text = await maskOutput(chat, prov, msg, st, signal, queue)(text);
      } else if (masked) text = maskText(chat, text);      // a write's answer and a refusal name the path with its real values, put back for the device
      end(k, { ...o, text });
    }
    queue();
  }
  return results;
}
// The box and the files a command left in /workspace/out, under the reply. With one computer in play: the box of every
// answer that has one and the files of every answer with a list, as before. With more: per computer (computerOut: its
// box, its name, and the list of its last answer that had one), and sandboxBox and sandboxFiles, which older pages
// read, always written together, from the last answer with a list, so that a list is never downloaded from the box of
// another computer.
function keepBox(msg, at, r) {
  if (!at.offer.multi) { if (r.box) msg.sandboxBox = r.box; return; }
  if (!r.box) return;
  const out = msg.computerOut || (msg.computerOut = {}), was = out[at.key];
  out[at.key] = { box: r.box, files: was ? was.files : [], name: at.offer.shown[at.offer.keys.indexOf(at.key)] };
}
function keepFiles(msg, at, r) {
  if (!Array.isArray(r.files)) return;
  const files = r.files.slice(0, 30);
  if (!at.offer.multi) { msg.sandboxFiles = files; return; }
  if (msg.computerOut && msg.computerOut[at.key]) msg.computerOut[at.key].files = files;
  // An empty folder on one computer never hides the files another computer of the reply left from older pages, which
  // show only sandboxFiles: they keep those of the last other computer that has files, with its box.
  const other = files.length ? null : Object.values(msg.computerOut || {}).filter(o => o && o.box && o.box !== r.box && fileList(o).length).pop();
  const box = other ? other.box : r.box;
  if (box) msg.sandboxBox = box; else delete msg.sandboxBox;
  msg.sandboxFiles = other ? fileList(other) : files;
}
// The files of a computer of a reply (computerOut) that are files: a list of another shape (an imported file, another
// device, a later page) gives only the objects with a path.
const fileList = o => Array.isArray(o.files) ? o.files.filter(f => f && typeof f === 'object' && typeof f.path === 'string') : [];
// What commands printed is read for names one output at a time per chat (features/mask.js readForNames): outputs of
// two computers that come back at once would otherwise both work on the chat's map, and each count the other's names.
const READING = new WeakMap();
function inTurn(chat, read) {
  const next = (READING.get(chat) || Promise.resolve()).then(read, read);
  READING.set(chat, next.catch(() => {}));
  return next;
}
// What the server answered to a command, with each sandbox secret (list: allSecrets()) hidden wherever a command can
// put one: what it printed, the logs of the scripts, the notes of the server, the hosts the network list refused, the jobs
// that stopped when it replaced the sandbox and the names of the files it left in /workspace/out. Such a file is kept with its name as shown and hidden: true, and its
// real path stays in the memory of this page only (realPath), so that it can be downloaded while the page is open.
const realPath = new WeakMap();
export function hideRun(r, list) {
  const hide = t => hideSecrets(String(t), list);
  for (const k of ['stdout', 'stderr', 'log']) if (typeof r[k] === 'string') r[k] = hide(r[k]);
  for (const k of ['notes', 'blocked']) if (Array.isArray(r[k])) r[k] = r[k].map(hide);
  // The jobs that stopped when the server replaced the sandbox (runner/lib/boxes.js jobsIn) are named in the sandbox, so a
  // name can hold a secret; it is hidden whole here, before sandbox/words.js shortens the names.
  if (r.replaced && typeof r.replaced === 'object' && Array.isArray(r.replaced.jobs)) r.replaced = { ...r.replaced, jobs: r.replaced.jobs.map(hide) };
  if (Array.isArray(r.files)) r.files = r.files.map(f => {
    const real = String((f && f.path) || ''), shown = { ...f, path: hide(real) };
    if (shown.path !== real) { shown.hidden = true; realPath.set(shown, real); }
    return shown;
  });
  return r;
}
// What the command steps of a chat said before step st (their notes), each part between ' · ', kept with the chat: on
// every device and after a reload.
const notedIn = (chat, st) => ' · ' + (chat.messages || []).flatMap(m => m && Array.isArray(m.steps) ? m.steps : [])
  .filter(x => x && x !== st && x.t === 'cmd' && typeof x.note === 'string' && x.note).map(x => x.note).join(' · ') + ' · ';
/* ---- the files under the privacy mask ---- */
// The name a file gets in /workspace/data, by the sandbox's rule for names (runner/lib/files.js safeName): the page
// knows it, so it can tell the model, and ⟦NAME-1⟧ becomes _NAME-1_ there.
const inSandbox = n => { const s = String(n || 'file').split(/[\\/]/).pop().replace(/[^\w.\- ()]+/g, '_').slice(0, 120); return /^\.*$/.test(s) ? 'file' : s; };
// Another name for a file whose masked name an earlier one has (two names that differ only in case mask alike, and one
// would overwrite the other there): "a (2).txt", within the sandbox's 120 characters.
const another = (n, i) => { const dot = n.lastIndexOf('.'), ext = dot > 0 && n.length - dot <= 20 ? n.slice(dot) : '', tag = ` (${i})`;
  return (ext ? n.slice(0, dot) : n).slice(0, 120 - ext.length - tag.length) + tag + ext; };
// A file's name masked, with its extension kept where a value took it in: the e-mail pattern reads the .txt of
// "mail jan@voorbeeld.be.txt" as part of the address, and tools that go by the extension (pandoc, a glob of *.csv) would
// then miss the file. The name is masked without its extension only when that still hides the value that took it in
// (it ends in a placeholder) and the extension itself holds nothing to mask; else it is masked whole, as before
// ("mail jan@voorbeeld.be" without its .be is no address, and would go as it is).
function maskedName(chat, own) {
  const whole = maskText(chat, own), dot = own.lastIndexOf('.'), ext = dot > 0 ? own.slice(dot) : '';
  if (!/^\.[\p{L}\p{N}]{1,8}$/u.test(ext) || whole.endsWith(ext)) return whole;
  const stem = maskText(chat, own.slice(0, dot));
  return stem.endsWith('⟧') && maskText(chat, ext) === ext ? stem + ext : whole;
}
// The files of a chat (features/python.js runFiles under the mask, which gives text alone) as they go to the sandbox
// under the privacy mask: as the service sees them, with their texts and names masked, so that whatever a command
// prints of them holds no private value the service did not get as a placeholder. One whose masked text and name are
// its own goes as it is, with its own signature: once there, it is not sent again. Any other gets the signature of
// what goes, so a file masked anew, once the mask has learnt a name, goes again and replaces the copy there, and so
// does a text file that went before the mask was on and keeps its name. One the mask gives another name is listed in
// renamed, with its own signature, by which fileNotes tells a copy from before the mask that stays under its old name.
// A text that only masked is larger than the sandbox takes is marked grew, so that fileNotes says why it stays out.
// The name is masked as the file was attached (raw, where runFiles gives it), before the sandbox's rule takes letters
// such as ë out of it: a name the mask knows would no longer be found in what that leaves.
// A file that is no text after all (a later kind of file) is held back, as the mask holds such files back from the
// service. A file kept on the Sleutel server is fetched to be masked (fetching says so meanwhile); one that could not
// be fetched goes in lost. Masking every file for every command takes long in a large chat, so what a file was masked
// to is kept per chat, by its signature, for as long as the mask's state is the same (features/mask.js maskState).
const MASKED = new WeakMap();        // chat -> Map(f.sig -> { at, own, name, same, bytes, sig, sigFor } or { bad, size })
async function maskedFiles(chat, files, signal, lost, fetching) {
  const memo = MASKED.get(chat) || new Map(), out = [], held = [...(files.held || [])], renamed = [], used = new Set();
  MASKED.set(chat, memo);
  let state = maskState(chat);       // masking a file can add to the map, and so change it
  for (const f of files) {
    let m = memo.get(f.sig);
    if (!m || (!m.bad && m.at !== state)) {
      let raw;
      try { if (f.load) fetching(true); raw = f.load ? await f.load(signal) : f.bytes; }
      catch (err) { if (err.name === 'AbortError' || signal.aborted) throw err; lost.set(f.sig, f.name); continue; }
      finally { if (f.load) fetching(false); }
      let text = null;
      try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw); } catch { /* no text: held back below */ }
      if (text === null) m = { bad: true, size: raw.length };
      else {
        const own = typeof f.raw === 'string' && f.raw ? f.raw : f.name, masked = maskText(chat, text), name = inSandbox(maskedName(chat, own));
        const same = masked === text && name === f.name;
        m = { at: state = maskState(chat), own, name, same, bytes: same ? null : new TextEncoder().encode(masked) };
      }
      memo.set(f.sig, m);
    }
    if (m.bad) { held.push({ name: f.name, size: m.size, sig: f.sig }); continue; }
    let name = m.name;
    for (let i = 2; used.has(name); i++) name = another(m.name, i);
    used.add(name);
    if (m.same && name === f.name) { out.push(f); continue; }
    if (name !== f.name) renamed.push({ name: m.own, as: name, sig: f.sig });
    if (m.sigFor !== name) Object.assign(m, { sigFor: name, sig: m.bytes ? fileSig(name, m.bytes.length, m.bytes) : `${name}:as:${f.sig}` });
    const bytes = m.bytes;
    const grew = !!bytes && bytes.length > FILES_MAX && f.size <= FILES_MAX;
    out.push(bytes ? { name, size: bytes.length, sig: m.sig, bytes, own: m.own, ...(grew ? { grew } : {}) } : { name, size: f.size, sig: m.sig, own: m.own, ...(f.load ? { load: f.load } : {}), get bytes() { return f.bytes; } });
  }
  const now = new Set(files.map(f => f.sig));
  for (const k of memo.keys()) if (!now.has(k)) memo.delete(k);          // a file that left the chat
  return Object.assign(out, { missing: files.missing || [], held, asText: files.asText || [], renamed });
}
// What did not go along with the commands of a chat (features/python.js runFiles), as [what the model is told, what the
// step says], each said once for every change of it: files whose contents this browser does not have, and under the
// privacy mask the files it keeps out, those that went to the sandbox before it was on (also a text file the mask
// gives another name, whose copy from before stays under its own), the PDFs that are there as their text only, the
// files the mask gives another name there, those too large only once masked (grown), and the files whose names the
// sandbox's rule for names changed (named). known: what the page knows of the sandbox of the chat (its files by sig), and
// what it said last. noted: what the steps of the chat said before (notedIn).
function fileNotes(all, known, sig, big = [], lost = [], grown = [], noted = '') {
  const one = a => a.length === 1, list = a => a.join(', '), is = a => one(a) ? 'is' : 'are', it = a => one(a) ? 'it' : 'them';
  const and = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
  const held = all.held || [], renamed = all.renamed || [], out = held.filter(f => !known.sigs.has(sig(f))).map(f => f.name);
  const stays = [...held.filter(f => known.sigs.has(sig(f))), ...renamed.filter(f => known.sigs.has(f.sig))].map(f => f.name);
  const as = renamed.map(f => [f.name, f.as]);
  // A file attached under a name the sandbox's rule changed (inSandbox: letters such as ü, & or @ become _) is there under
  // another name than the model knows it by: [as attached, as in the sandbox]. Not one the privacy mask named (as, above),
  // and only one that is in the sandbox: a file too large, or that could not be fetched, is not. Said once for the chat,
  // by its steps (noted): the name stays the same in a new sandbox and after a reload, which make this page forget what
  // it told (known.told), and the rest of what it says then stays as it was.
  const maskNamed = new Set(renamed.map(f => f.as)), shownAs = ([n, a]) => `In the sandbox as ${a}: ${n}`;
  const named = all.flatMap(f => { const was = f.own || f.raw, now = inSandbox(f.name);
    return typeof was === 'string' && was && was !== now && !maskNamed.has(f.name) && known.sigs.has(sig(f)) ? [[was, now]] : []; })
    .filter(x => !noted.includes(` · ${shownAs(x)} · `));
  const renames = named.length ? [`Note: in /workspace/data, ${and(named.map(([n, a]) => `${n} is ${a}`))}: the sandbox keeps only the letters A to Z, digits, spaces and . _ - ( ) of a file name.`,
    named.map(shownAs).join(' · ')] : null;
  const text = all.asText || [], missing = all.missing || [], told = JSON.stringify([missing, out, stays, text, big, lost, as, grown]);
  if (told === known.told) return renames ? [renames] : [];
  known.told = told;
  return [
    missing.length && [`Note: this browser no longer has the contents of ${list(missing)}, so ${one(missing) ? 'it' : 'they'} did not come along to /workspace/data. If you need ${it(missing)} and ${one(missing) ? 'it is' : 'they are'} not there from before, ask the user to attach ${it(missing)} again.`,
      `Not sent along, as this browser no longer has ${one(missing) ? 'the file' : 'the files'}: ${list(missing)}`],
    out.length && [`Note: ${list(out)} ${is(out)} kept out of /workspace/data because of the privacy mask, which cannot mask pictures, PDFs without readable text or files that are not text.`,
      `Not in the sandbox because of the privacy mask: ${list(out)}`],
    stays.length && [`Note: ${list(stays)} went to /workspace/data before the privacy mask was turned on, and ${is(stays)} still there. Leave ${it(stays)} alone while the mask is on: it cannot mask what is in ${it(stays)}.`,
      `In the sandbox from before the privacy mask: ${list(stays)}`],
    big.length && [`Note: ${list(big)} ${is(big)} larger than ${FILES_MAX / 1e6} MB, more than the sandbox takes, so ${one(big) ? 'it' : 'they'} did not come along to /workspace/data. Ask the user for a smaller file, or for it in parts.`,
      `Too large for the sandbox (over ${FILES_MAX / 1e6} MB): ${list(big)}`],
    grown.length && [`Note: ${list(grown)} ${is(grown)} too large for the sandbox once ${one(grown) ? 'its' : 'their'} private values are replaced by placeholders, so ${one(grown) ? 'it' : 'they'} did not come along to /workspace/data.`,
      `Too large for the sandbox once masked: ${list(grown)}`],
    text.length && [`Note: because of the privacy mask, ${list(text)} ${is(text)} in /workspace/data only as the text read from ${it(text)}: ${list(text.map(n => n + '.txt'))}.`,
      `Only as text, because of the privacy mask: ${list(text)}`],
    // The model gets this masked, as all it is told: the name it knows the file by is the placeholder.
    as.length && [`Note: because of the privacy mask, ${list(as.map(([n, a]) => `${n} is in /workspace/data as ${a}`))}.`,
      as.map(([n, a]) => `In the sandbox as ${a}: ${n}`).join(' · ')],
    renames,
    lost.length && [`Note: ${list(lost)} could not be fetched from the Sleutel server, where ${one(lost) ? 'it is' : 'they are'} kept, so ${one(lost) ? 'it' : 'they'} did not come along to /workspace/data. If you need ${it(lost)}, try again in a moment, or ask the user to attach ${it(lost)} again.`,
      `Not sent along, as ${one(lost) ? 'it' : 'they'} could not be fetched from the Sleutel server: ${list(lost)}`],
  ].filter(Boolean);
}
// A name a command gave a file, as this device shows it. Under the privacy mask a command writes the placeholders it ran
// with, as the service writes them (⟦NAME-1⟧) or as the sandbox's rule for names made them (_NAME-1_): each gets its
// real value back where the chat's map holds it, whatever the mask's state now. A placeholder can stand for a sandbox
// secret written in the chat, so the secrets are hidden again.
const realName = (chat, p) => { const map = (chat && chat.maskMap) || {};
  return hideSecrets(unmaskText(chat, String(p)).replace(/_([A-Z]+-\d+)_/g, (x, k) => map[`⟦${k}⟧`] || x), allSecrets()); };
// A file of under 20 MB that is text and holds a placeholder of the chat comes with the real values, for the same
// reason; bytes that are no text come as they are (the model's hint says that such a file keeps the placeholders).
// A placeholder escaped as JSON writes it by default (Python's json.dump, pandas: \u27e6NAME-1\u27e7) or as XML and HTML
// can write it (&#10214;NAME-1&#10215;) gets its value written the same way, so that the file still reads; one the
// chat's map does not hold stays as it is.
const XML_CHAR = c => `&#${c.charCodeAt(0)};`;
async function realFile(chat, blob) {
  if (!chat.maskMap || blob.size >= 20e6) return blob;
  let t;
  try { t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await blob.arrayBuffer()); } catch { return blob; }
  // A NUL byte is in no text: such a file (a tar of text files) is valid UTF-8, but its sizes would no longer fit.
  if (t.includes('\0')) return blob;
  const map = chat.maskMap, back = (x, k, write) => typeof map[`⟦${k}⟧`] === 'string' ? write(map[`⟦${k}⟧`]) : x;
  const real = unmaskText(chat, t)
    .replace(/\\u27e6([A-Z]+-\d+)\\u27e7/gi, (x, k) => back(x, k, v => JSON.stringify(v).slice(1, -1)))
    .replace(/&#(?:10214|x27e6);([A-Z]+-\d+)&#(?:10215|x27e7);/gi, (x, k) => back(x, k, v => v.replace(/[&<>"']/g, XML_CHAR)));
  return real === t ? blob : new Blob([real], { type: blob.type });
}
// What a Download that failed says: the runner's bare 'not found' (no such file in the sandbox, runner/lib/files.js), that
// the file was cleaned up; a sentence of the runner about it (its sandbox is not running, the file is too large), as it
// is; anything else in the words of the sandbox's places (sandbox/api.js sbxWords): a sign-in to this site that ran out,
// a page in the API's place, the API's bare 'Server error', no answer at all. The runner's answer for a failure it has no
// words for (runner/lib/http.js: RAW and the raw text of the failure, such as a path on the server) is no sentence for
// the person, and no run either: it is said as such a 500 without words of its own.
const GONE = 'This file is no longer in the sandbox (it is cleaned up after a while without use). Ask Sleutel to make it again.';
const RAW = /^The sandbox could not run this: /;
function downloadFailed(e) {
  const raw = !!e && typeof e.said === 'string' && RAW.test(e.said), said = e && !raw ? e.said : '';
  if (e && e.status === 404 && !e.page && !sentenceOf(said)) return GONE;
  if (e && (e.status === 404 || e.status === 413) && sentenceOf(said)) return said;
  return 'The file could not be downloaded. ' + sbxWords(raw ? { status: e.status } : e);
}
// A file under a reply comes from the sandbox it was made in, by its box (box): the one of its computer, or the one an
// older page kept with the reply (sandboxBox). A reply from before replies kept a box has none: its file then comes from
// the sandbox of its chat in the default environment. The request does not follow a redirect (the sign-in page of
// Cloudflare Access), which is read as sbxCall reads it (sandbox/api.js sbxFailure).
async function sandboxDownload(chat, box, f) {
  // A file whose name holds a sandbox secret goes by its real path, which only this page knows (hideRun), and is saved
  // under the name it shows.
  const path = f.hidden ? realPath.get(f) : f.path;
  if (!path) { toast('The name of this file holds a sandbox secret, which Sleutel does not keep. Ask Sleutel to give the file another name, then download it.'); return; }
  try {
    let res;
    try { res = await fetch('/api/sandbox/file', { method: 'POST', credentials: 'same-origin', redirect: 'manual', headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify(box ? { box, path } : { session: chat.id, path }) }); }
    catch { throw Object.assign(new Error('the Sleutel server could not be reached'), { unreached: true }); }
    if (!res.ok) throw await sbxFailure(res);
    const url = URL.createObjectURL(await realFile(chat, await res.blob())), a = el('a'); a.href = url; a.download = realName(chat, f.path.split('/').pop()); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (e) { toast(downloadFailed(e)); }
}
/* ---- a host the network list refused ---- */
// 'a', 'a and b', 'a, b and c'.
const listed = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
// The hosts the person allowed under a step since the last command in each environment, by its id: the next command
// there takes them, and its result tells the model once (runOn), so that it tries again what the list refused. In
// memory only: after a reload the network list itself still has them, only that note is gone.
const ALLOWED = new Map();
function takeAllowed(e) {
  if (!e || !ALLOWED.has(e.id)) return [];
  const had = [...ALLOWED.get(e.id)], now = hostsOf(e);
  ALLOWED.delete(e.id);
  return had.filter(h => now.includes(h));                  // one taken out of the list again since is not said
}
const hostsOf = e => (Array.isArray(e.hosts) ? e.hosts : []).map(h => cleanHost(h));
// The refused hosts a step offers to allow: those runOn kept with it (st.blocked), read as data, as a chat file can bring
// any step (core/chat-file.js): strings, at most 20, each a host as the network list of an environment takes it
// (envs.js HOST_RULE). Not a host written in numbers, which names no site, nor a pattern; at most 5.
const NUMBERS = /^[\d.]+(:\d+)?$/;
// Nor one the runner would refuse in the list (runner/lib/hosts.js parseRule): a name of more than 253 characters, or a
// port outside 1 to 65535. Allowed, it would make every command of the environment fail until it is taken out again.
const runnerTakes = h => { const m = /:(\d+)$/.exec(h); return h.length - (m ? m[0].length : 0) <= 253 && (!m || (+m[1] >= 1 && +m[1] <= 65535)); };
const refusedOf = st => !Array.isArray(st.blocked) ? [] : [...new Set(st.blocked.slice(0, 20).filter(h => typeof h === 'string').map(h => cleanHost(h))
  .filter(h => HOST_RULE.test(h) && !h.startsWith('*.') && !NUMBERS.test(h) && runnerTakes(h)))].slice(0, 5);
// Under a command whose hosts the network list of its environment refused (main.js hands this to ui/steps.js): a button
// per host, Allow <host>, which puts it in that list. Nothing is allowed without the click, and the button says which
// environment and which host. It is drawn from the step and the environment as they are at each drawing: a host the list
// has (allowed here, on another device, or by hand) reads Allowed, so the row reads the same after a click, a reload or a
// sync. Only for an environment that still exists and still uses a list of hosts. null: nothing to offer.
export function sandboxStepMore(st) {
  if (!st || !st.done || typeof st.envId !== 'string' || !st.envId) return null;
  const e = envById(st.envId), hosts = e && envNet(e) === 'limited' ? refusedOf(st) : [];
  if (!hosts.length) return null;
  const w = el('div', 'cmd-allow'), name = envName(e), has = hostsOf(e);
  w.dataset.env = st.envId;
  for (const h of hosts) { const b = pbtn('', () => allowHost(st, h, b, name), 'btn btn-small'); b.dataset.host = h; allowedAs(b, h, name, has.includes(h)); w.appendChild(b); }
  keepAllowFocus(w, uiOf(st));
  watchAllowRows();
  return w;
}
// A host taken out of the list again (in the editor of the environment, or on another device) reads Allow again under
// its step once Settings closes or the settings come from the server, though the thread is not drawn anew then: the rows
// in the page are brought up to date where they are, so that a focus on one of their buttons stays.
let watching = false;
function watchAllowRows() {
  if (watching) return;
  watching = true;
  const fresh = () => document.querySelectorAll('#thread .cmd-allow[data-env]').forEach(w => {
    const e = envById(w.dataset.env);
    if (!e || envNet(e) !== 'limited') return;              // a click says why there is nothing to allow (allowHost)
    const has = hostsOf(e);
    w.querySelectorAll('button[data-host]').forEach(b => allowedAs(b, b.dataset.host, envName(e), has.includes(b.dataset.host)));
  });
  $('settings').addEventListener('close', fresh);
  on('settings-replaced', fresh);
}
// A button that is done says so, and stays where it is with the focus on it: a second press changes nothing.
function allowedAs(b, h, name, allowed) {
  b.textContent = (allowed ? 'Allowed ' : 'Allow ') + h;
  b.title = allowed ? `Commands in “${name}” may reach ${h}` : `Commands in “${name}” may then reach ${h}`;
  if (allowed) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
}
// The environment is found again by its id when the button is pressed: the settings come back from the server as objects
// of their own, it may have been deleted, or set to another kind of network, since the step was drawn.
function allowHost(st, h, b, name) {
  const e = envById(st.envId);
  // Allowed does nothing, unless the host was taken out of the list since the button was drawn.
  if (b.getAttribute('aria-disabled') === 'true' && (!e || hostsOf(e).includes(h))) return;
  if (!e) { toast(`“${name}” was deleted meanwhile.`); return; }
  if (envNet(e) !== 'limited') { toast('This environment no longer uses a list of hosts.'); return; }
  if (!hostsOf(e).includes(h)) e.hosts = [...(Array.isArray(e.hosts) ? e.hosts : []), h];
  envsChanged();
  allowedAs(b, h, envName(e), true);
  toast(`Commands in “${envName(e)}” may now reach ${h}.`);
  if (!ALLOWED.has(e.id)) ALLOWED.set(e.id, new Set());
  ALLOWED.get(e.id).add(h);
}
// The thread is drawn anew for news and for every change of a reply: a button of the row that had the focus keeps it, on
// the same host, as a question keeps its own (keepFocus). By a record of the row's own (allowAt), never by the question's,
// which may still point at Run: an Enter meant for Run must not allow a host.
function keepAllowFocus(w, u) {
  const buttons = () => [...w.querySelectorAll('button')];
  w.addEventListener('focusin', e => { u.allowAt = buttons().indexOf(e.target); });
  w.addEventListener('focusout', e => {
    if (e.relatedTarget) { if (!w.contains(e.relatedTarget)) u.allowAt = -1; return; }
    queueMicrotask(() => { if (w.isConnected && !w.contains(document.activeElement)) u.allowAt = -1; });
  });
  if (u.allowAt >= 0) queueMicrotask(() => {
    const a = document.activeElement, b = buttons()[u.allowAt];
    if (b && w.isConnected && (!a || a === document.body)) b.focus({ preventScroll: true });
  });
}
// For the parts under a reply (a list that main.js gives to ui/message.js): the files commands left to download. A reply
// with several computers in play keeps them per computer (computerOut): a line for each computer that has files, in the
// order its steps ran, each downloading from that computer's own sandbox. Otherwise the line of before, from the box
// the reply kept, which is also what an older page wrote.
// The files the AI wrote in Sleutel out of a paired device come after them, a line per device (From “Laptop”:), each
// downloaded through the server when it is pressed, which asks the device again (deviceDownload).
export const sandboxFilesPart = ({ chat, m }) => {
  const per = filesPerComputer(m), devices = outOf(m);
  const box = per.length ? el('div') : m.sandboxFiles && m.sandboxFiles.length ? sandboxFilesEl(chat, m) : null;
  if (per.length) per.forEach(([name, o]) => box.appendChild(filesLine(chat, `From “${name}”:`, o.box, o.files)));
  if (!devices.length) return box;
  const w = el('div');
  if (box) w.appendChild(box);
  devices.forEach(([key, o]) => w.appendChild(deviceFilesLine(chat, key, o)));
  return w;
};
function deviceFilesLine(chat, key, o) {
  const w = el('div', 'sbx-files'), t = el('span'); t.textContent = `From “${o.name}”:`; w.appendChild(t);
  o.files.forEach(f => {
    const b = el('button', 'code-copy', I.down + '<span></span>'); b.type = 'button';
    b.querySelector('span').textContent = `${nameOf(f.path)}${Number.isSafeInteger(f.size) ? ` (${sizeText(f.size)})` : ''}`;
    b.title = `Download it from “${o.name}”; the device may ask first`;
    b.addEventListener('click', () => deviceDownload(chat, key, o.name, f, b));
    w.appendChild(b);
  });
  return w;
}
// A file of Sleutel out, fetched from the device through the server when it is pressed: the device decides it again, as
// a read for the person's browser, and may ask there; nothing of it goes to the AI, so no service is named. A No, no
// answer or a file that is gone there says why, in the device's words where it gave them.
async function deviceDownload(chat, key, shown, f, b) {
  if (b.getAttribute('aria-busy') === 'true') return;
  const file = nameOf(f.path);
  if (deviceState(key) === 'unknown') await ensureDevices();
  const d = deviceById(key);
  if (!d || deviceState(key) === 'unpaired') { toast(notDownloaded({ status: 'refused', reason: 'unpaired' }, { shown, file })); return; }
  b.setAttribute('aria-busy', 'true');
  toast(`Asking “${shown}” for “${file}”…`);
  try {
    const got = await downloadFromDevice(d, { chat: { id: chat.id, title: chat.private ? '' : chat.title || '', private: !!chat.private }, folder: f.folder, path: f.path });
    if (got.no) { toast(notDownloaded(got.no, { shown, file })); return; }
    const url = URL.createObjectURL(got.blob), a = el('a'); a.href = url; a.download = got.name || file; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast(`“${file}” came from “${shown}”.`);
  } catch (e) { toast(`“${file}” did not come from “${shown}”: ${String(e.message).replace(/\.$/, '')}.`); } finally { b.removeAttribute('aria-busy'); }   // one full stop, also after a sentence (signed out)
}
// The computers of a reply that left files, as [name, { box, files }], in the order of its steps.
function filesPerComputer(m) {
  const out = m.computerOut && typeof m.computerOut === 'object' ? m.computerOut : {};
  const steps = Array.isArray(m.steps) ? m.steps.filter(x => x && x.t === 'cmd' && typeof x.computer === 'string').map(x => x.computer) : [];
  const keys = [...new Set([...steps, ...Object.keys(out)])].filter(k => Object.hasOwn(out, k));
  const nameOf = (k, o) => typeof o.name === 'string' && o.name ? o.name : envName(envOfKey(k));
  return keys.filter(k => out[k] && typeof out[k].box === 'string').map(k => [nameOf(k, out[k]), { box: out[k].box, files: fileList(out[k]) }]).filter(([, o]) => o.files.length);
}
export function sandboxFilesEl(chat, m) { return filesLine(chat, 'From the sandbox:', m.sandboxBox, m.sandboxFiles); }
function filesLine(chat, words, box, files) {
  const w = el('div', 'sbx-files'), t = el('span'); t.textContent = words; w.appendChild(t);
  files.forEach(f => { const b = el('button', 'code-copy', I.down + `<span></span>`); b.type = 'button'; b.querySelector('span').textContent = `${realName(chat, f.path)} (${f.size >= 1e6 ? (f.size / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(f.size / 1000)) + ' KB'})`; b.addEventListener('click', () => sandboxDownload(chat, box, f)); w.appendChild(b); });
  return w;
}
