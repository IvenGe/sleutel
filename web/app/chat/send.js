// Sending a message and receiving the reply as it is written.
import { $, uid } from '../core/dom.js';
import { emit, on } from '../core/events.js';
import { capEffort, goesTo, PROVIDERS, tierOf, toolsOk } from '../core/providers.js';
import { app, holdChat, replyHere } from '../core/app.js';
import { baseOf, keyOf, ready, S } from '../core/settings.js';
import { answerOf, current, plainText, projectById } from '../core/chats.js';
import { saveChats, saveSettings } from '../core/save.js';
import { writeChatsLocal } from '../core/local.js';
import { blockKind } from '../core/stored-rules.js';
import { keepOnServer, withBytes } from '../core/stored.js';
import { secretIn } from '../core/passwords.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { endedNews, stepsEl, updateSteps } from '../ui/steps.js';
import { maxInputOf, modelList, modelName } from './models.js';
import { apiError, ask, explain, headers, onRoad, PER_MINUTE, settle, siteSays } from './api.js';
import { allowedOptions, routeQuestion, routerModel, shortenHistory } from './router.js';
import { formatFor } from './formats/index.js';
import { TURN_LEAD } from './formats/shared.js';
import { busyOf, busyWait, pause, PATIENCE, readEvents, silence } from './stream.js';
import { ownTexts, systemText } from './system.js';
import { CONTINUE_TEXT } from './cutoff.js';
import { countBody, smallerFor, tooLongOf, VARIANT } from './too-long.js';
import { stripV, tailFrom } from './versions.js';
import { renderProse } from '../ui/markdown.js';
import { renderList } from '../ui/sidebar.js';
import { nearBottom, paintTop, toBottom } from '../ui/thread.js';
import { renderAll } from '../ui/navigation.js';
import { autosize, syncSend } from '../ui/composer.js';
import { heldStep, markRead, MASK_HINT, maskCount, maskFiles, maskLabel, maskMessages, maskOn, maskText, noteSent, readAll, readForNames, unmaskText } from '../features/mask.js';
import { agentTexts, runCouncil } from '../features/council.js';
import { makePlan, planNote, planWords } from '../features/plan.js';
import { speak } from '../features/voice.js';
import { canvasNote, canvasWords } from '../features/canvas.js';
import { MEMORY_HINT, memoryAfter } from '../features/memory.js';
import { knowledgeNote } from '../features/kb.js';
import { readLinks } from '../features/links.js';
import { startCompare } from '../features/compare.js';
import { addSpend, askBudget, overBudget } from '../features/costs.js';
import { longPrompt } from '../core/prices.js';
import { sandboxReady } from '../sandbox/api.js';
import { devicesRead, filesGoTo, fitRequest, mergeSaid, noteOf, roundsFor, sandboxCalls, sandboxHint, sandboxOffer } from '../sandbox/tool.js';
import { openKeyFor } from '../ui/settings.js';

// What a message without a model says: where the models of that service come from, and where its connection is checked.
const noModelText = p => PROVIDERS[p] && !PROVIDERS[p].onDevice
  ? `No model found for ${PROVIDERS[p].name}. Check its connection in Settings › Models & keys.`
  : 'No model found on your local server. Load one there, then check the connection in Settings › Models & keys.';
// What there is of a reply is kept in this browser while it is written, so that a page that is closed or loaded again
// halfway still has the question, the files that went with it and the reply so far, which then says it was
// interrupted. Under the privacy mask the reply holds placeholders until it ends: what is kept of it is keptAs.
const keepSoFar = chat => { if (app.chats.includes(chat)) writeChatsLocal(); };
// When each chat's last request for a reply was answered, by chat id, in this page only: a service that caches the
// beginning of a request (Anthropic) is told how long ago that was (ctx.since), as its next request may read it.
const askedAt = new Map();
// A reply as it is stored while it is written, by keepSoFar or by any other save meanwhile. Under the privacy mask its
// texts get the real values in the places of the placeholders, as its end gives them (runAssistant), and lose the start
// of a placeholder that is still coming.
function keptAs(chat, m) {
  if (!chat.maskMap) return { ...m };
  const real = t => unmaskText(chat, t).replace(/⟦[A-Z]*-?\d*$/, '');
  return { ...m, content: m.content.map(b => b.text ? { ...b, text: real(b.text) } : b), ...(m.reasoning ? { reasoning: real(m.reasoning) } : {}),
    ...(m.steps ? { steps: m.steps.map(st => st.text ? { ...st, text: real(st.text) } : st) } : {}) };
}
// Before a message that holds a saved password or a key Sleutel uses goes out, Sleutel asks (Settings › Passwords &
// keys, while 'Warn before sending a password in a message' is on, which it is unless it was turned off). It never
// says which one, nor shows it. Cancel leaves the message in the box.
const holdsSecret = text => !!text && !(S.vaultOpts && S.vaultOpts.warnSend === false) && secretIn(text);
function sendAnyway(what, words) {
  const to = goesTo(S.provider), w = words ? words(what) : null;
  if (w) return confirmDialog(w.title, w.text, w.yes, { danger: true });
  return confirmDialog(what === 'key' ? 'Send a key?' : 'Send a saved password?',
    `This message holds ${what === 'key' ? 'one of the keys Sleutel uses' : 'one of your saved passwords'}. It would go to ${to}.`, 'Send anyway', { danger: true });
}
// May this text go out as a message? True at once when it holds no saved password or key; else after the question.
// The message box (submit) and the box that edits a sent question (ui/versions.js) both ask it. The box that edits the
// last reply asks it too, with words of its own (words(what) gives { title, text, yes }): its Save sends nothing yet.
export async function mayGoOut(text, words) { const what = holdsSecret(text); return !what || await sendAnyway(what, words); }
// A message of its own for submit: { text, files }, files being blocks (features/python.js sends the result of a run so).
// The click of Send hands submit its event, which is none.
const givenOf = g => !!g && typeof g === 'object' && !(typeof Event !== 'undefined' && g instanceof Event) && (typeof g.text === 'string' || Array.isArray(g.files)) ? g : null;
// What is said when a message is to go while a reply is being written in another chat: given the id of that chat and
// its name (null for a chat the list does not show, a private one). ui/events.js hands it over as it wires the message
// box: a toast with a step that opens that chat. Send, Enter, Retry, Continue and Send the result to Sleutel
// (features/python.js, through submit) say so alike.
let elsewhere = () => {};
export function setElsewhere(fn) { if (typeof fn === 'function') elsewhere = fn; }
function sayElsewhere() {
  const id = app.streaming && app.streaming.chatId, c = app.chats.find(x => x.id === id);
  elsewhere(id, c && !c.private ? c.title : null);
}
// Sends what the message box holds, or, given { text, files }, that text and those blocks instead: the box, its draft
// (ui/drafts.js) and the files waiting in it (app.pendingFiles) then stay as they are, and after a question only a reply
// that started meanwhile stops it. The rest is as for the box: the checks of the service and the model, the questions
// about a saved password or key and about the budget, a new chat when none is open, the files kept on the server, then
// the work plan or the reply. A reply is written in its own chat: Send while it is written stops it there, and in
// another chat stops nothing and sends nothing; the box, its draft and its files stay, and it is said where the reply
// is being written.
export async function submit(given) {
  if (replyHere()) { app.streaming.controller.abort(); return; }
  const own = givenOf(given), input = $('input'), text = own ? String(own.text || '').trim() : input.value.trim();
  const files = own ? (Array.isArray(own.files) ? own.files : []).filter(b => b && typeof b === 'object') : null;
  if (!text && !(own ? files.length : app.pendingFiles.length)) return;
  if (app.streaming) { sayElsewhere(); return; }
  if (!ready(S.provider)) { openKeyFor(S.provider); return; }
  if (!S.model) { toast(noModelText(S.provider)); return; }
  // Whether what is to go changed while a question waited: a reply started meanwhile, or (for the box) its text changed.
  const moved = () => !!app.streaming || (!own && input.value.trim() !== text);
  // The question waits for an answer: the message is sent as it stands then, unless a reply started meanwhile.
  if (holdsSecret(text)) {
    if (!await mayGoOut(text)) { if (!own) input.focus(); return; }
    if (moved()) return;
  }
  // Over the monthly budget (Settings › Usage & costs), Send asks first, at most once a day; a model on this computer
  // costs nothing and is not asked about. Cancel leaves the message in the box; after the answer it goes as after the
  // question above. Retry, Continue and the steps of a work plan do not ask.
  if (!PROVIDERS[S.provider].onDevice && overBudget()) {
    if (!await askBudget()) { if (!own) input.focus(); return; }
    if (moved()) return;
  }
  let chat = current();
  if (!chat) { chat = { id: uid(), title: (text || (own ? files[0].fileName || 'New chat' : app.pendingFiles[0].name)).slice(0, 48), pinned: false, createdAt: Date.now(), updatedAt: Date.now(), messages: [] }; if (app.privateNext) { chat.private = true; app.privateNext = false; } const pid = app.draftProject || app.filterProject; if (pid && projectById(pid)) chat.projectId = pid; app.draftProject = null; if (app.draftComputers) Object.assign(chat, app.draftComputers); app.draftComputers = null; app.chats.push(chat); app.currentId = chat.id; }
  const content = own ? files.slice() : app.pendingFiles.map(f => f.block);
  if (text) content.push({ type: 'text', text });
  // A message that was dictated says where the sound went (features/voice.js: 'browser' or 'openai'), for the step of
  // the privacy mask.
  const said = !own && text && input.dataset.dictated; if (!own) delete input.dataset.dictated;
  chat.messages.push({ role: 'user', content, ...(said ? { dictated: said } : {}) });
  saveChats();
  // Now that the chat has its id, its large files go to the Sleutel server (not those of a private chat). Each stays in
  // the message as it is until the server has it; then the chat keeps a reference in its place (core/stored.js).
  keepOnServer(chat, content);
  if (!own) { input.value = ''; autosize(); app.pendingFiles = []; }
  if (S.planMode && !chat.private) await makePlan(chat); else await runAssistant(chat);
}
// Continue (continueReply below) asks the model to go on with a reply that was cut off, in a question of its own: the reply
// to it is the same model going on, so Retry under it asks no agent, no other model and no router either.
const CONTINUING = { noCouncil: true, noCompare: true, noRoute: true };
const askedOf = (u, opts) => u && u.cont ? { ...(opts || {}), ...CONTINUING } : opts;
// Retry writes the last reply again, as a version of it. While a reply is being written it waits: in another chat that
// reply is left alone, and it is said where it is being written, as Send says it.
export async function retry(chat, opts) {
  if (app.streaming) { if (app.streaming.chatId !== chat.id) sayElsewhere(); return; }
  const last = chat.messages[chat.messages.length - 1];
  let keep = null, at = -1;
  if (last && last.role === 'assistant') { at = chat.messages.length - 1; keep = last.versions ? last.versions.slice() : []; keep[last.versions ? last.vi : 0] = tailFrom(chat, at); chat.messages.pop(); }
  if (keep) {                                                                       // the new reply becomes version n+1 of this answer
    const u0 = chat.messages[chat.messages.length - 1];
    if (u0 && u0.planStep && chat.plan) opts = { ...(opts || {}), planNote: planNote(chat.plan, u0.planStep - 1) };
    opts = askedOf(u0, opts);
    // It is a version from the start, so that what is saved while it is written still holds the answers before it.
    const run = runAssistant(chat, opts), nm = chat.messages[at];
    nm.versions = [...keep, [stripV(nm)]]; nm.vi = keep.length; keepSoFar(chat);
    await run;
    nm.versions[nm.vi] = [stripV(nm)]; saveChats(); renderAll();
    return;
  }
  const u = chat.messages[chat.messages.length - 1];
  if (u && u.planStep && chat.plan) opts = { ...(opts || {}), planNote: planNote(chat.plan, u.planStep - 1) };
  await runAssistant(chat, askedOf(u, opts));
}
// Continue under a reply that was cut off (ui/message-parts.js continuePart, chat/cutoff.js canContinue): a question of
// Sleutel's own words asks the chosen model to go on where the reply stopped, and the model writes on in a reply of its
// own. Nothing is put in the model's mouth: the reply so far goes as its turn, as any earlier reply does. Under the
// privacy mask the question is not read for names (Sleutel wrote it). The ready and model checks are those of Send.
export async function continueReply(chat) {
  if (app.streaming) { if (app.streaming.chatId !== chat.id) sayElsewhere(); else toast('Wait until the reply is finished'); return; }
  if (!ready(S.provider)) { openKeyFor(S.provider); return; }
  if (!S.model) { toast(noModelText(S.provider)); return; }
  const q = { role: 'user', cont: true, content: [{ type: 'text', text: CONTINUE_TEXT }] };
  chat.messages.push(maskOn(chat, S.provider) ? markRead(q) : q);
  saveChats();
  await runAssistant(chat, { ...CONTINUING });
}
// A step of a work plan adds no block of memory. Where the instructions keep the hint about memory while a plan runs
// (a service that caches them, below), the note for the step says so.
const PLAN_NO_MEMORY = 'Add no ```memory or ```forget block to the result of a step.';
export async function runAssistant(chat, opts = {}) {
  let prov = S.provider, model = S.model, routed = false, routeWeb = false, level = 3, routeSt = null, maskSt = null, sayMask = null;
  const history = chat.messages.slice();
  const msg = { role: 'assistant', content: [{ type: 'text', text: '' }], provider: prov, model, pending: true, unfinished: true, steps: [], sources: [] };
  Object.defineProperty(msg, 'toJSON', { configurable: true, value: () => keptAs(chat, msg) });     // until the end below
  chat.messages.push(msg); chat.updatedAt = Date.now(); keepSoFar(chat);
  const controller = new AbortController();
  let heard = '';                        // what the status line said before the last drawing of the reply (replyNews)
  // at: when the last piece of the reply (its text, a step, a result) came; the screen stays on while it keeps coming,
  // also in a chat that is not on screen (features/awake.js).
  const live = app.streaming = { controller, chatId: chat.id, at: Date.now() };
  // The thread is busy while the reply is written; its end is said in the status line outside it (replyNews). Sending
  // scrolls to the new message, unless Settings › Appearance says to keep the place in the chat.
  $('thread').setAttribute('aria-busy', 'true');
  renderAll(); if (S.look?.scrollOnSend !== false) toBottom();

  // The reply on screen is drawn again as it comes in, but not with every piece: the next draw comes at the next frame at
  // the earliest, and waits three times as long as the last one took after it ended (a long reply takes longer to draw
  // with every piece, and would otherwise keep the page from doing anything else). The steps are drawn again only when
  // one changed (queue); more text only asks for a draw (more). The end of the reply draws it whole (renderAll below).
  let raf = 0, timer = 0, dirty = true, lastEnd = 0, lastTook = 0;
  const paint = () => {
    raf = 0;
    if (app.currentId !== chat.id || !msg.pending) return;          // a draw asked for after the end: the end drew it whole
    const node = $('thread').lastElementChild; if (!node || !node._prose) return;
    const t0 = performance.now(), stick = nearBottom();
    // A local model that writes its thinking into the text (<think>…) has it shown as a step from that text.
    if (dirty || (!msg.steps.length && /^\s*<think>/i.test(msg.content[0].text))) { node._steps = updateSteps(node._steps, stepsEl(msg, true)); dirty = false; }
    const shown = answerOf(msg);
    if (shown) {
      renderProse(node._prose, unmaskText(chat, shown), false);
      const lastBlock = node._prose.lastElementChild;
      if (lastBlock && !lastBlock.classList.contains('code')) (lastBlock.tagName === 'UL' || lastBlock.tagName === 'OL' ? lastBlock.lastElementChild || lastBlock : lastBlock).insertAdjacentHTML('beforeend', ' <span class="caret"></span>');
    }
    if (stick) toBottom();
    lastEnd = performance.now(); lastTook = lastEnd - t0;
  };
  const tick = () => {
    raf = 0;
    const left = lastEnd + 3 * lastTook - performance.now();
    if (left > 0) timer = setTimeout(() => { timer = 0; raf = requestAnimationFrame(paint); }, left); else paint();
  };
  const more = () => { live.at = Date.now(); if (!timer && !raf) raf = requestAnimationFrame(tick); };
  const queue = () => { dirty = true; more(); };
  const step = st => { msg.steps.push(st); queue(); return st; };
  const addSource = c => { if (c && /^https?:/i.test(c.url || '') && !msg.sources.some(x => x.url === c.url)) msg.sources.push({ url: c.url, title: c.title || c.url }); };
  const keeper = setInterval(() => keepSoFar(chat), 10000);
  let largest = 0;                                    // the prompt of the largest request of this reply (reply.usage)

  try {
    await readLinks(chat, history, step, queue, controller.signal);
    // Save tokens: let the local model decide whether it can answer itself or the question has to go to the cloud model.
    const frontierName = modelName(prov, model);
    if (opts.forceFrontier) step({ t: 'route', label: `Sent to ${frontierName}`, reason: 'because you asked for it', done: true });
    // Not for Continue (opts.noRoute): the model that wrote the reply so far writes the rest of it.
    else if (S.saveTokens && !opts.noRoute && !PROVIDERS[prov].onDevice && ready('local') && routerModel()) {
      const lastUser = history[history.length - 1] || { content: [] };
      const rule = S.research ? 'research needs the cloud model' : S.connectors.some(c => c.on) ? 'connectors need the cloud model'
        : lastUser.content.some(b => blockKind(b) === 'document') ? 'the local model cannot read PDF files' : lastUser.content.some(b => blockKind(b) === 'image') ? 'the message has an image' : '';
      const options = allowedOptions(), cloud = options.filter(o => !PROVIDERS[o.prov].onDevice);
      const st = routeSt = step({ t: 'route', label: 'Asking your local model who should answer', reason: '' });
      let d;
      if (!cloud.length) d = { pick: { prov, model }, web: false, reason: 'no cloud models allowed, using your chosen model' };
      else if (rule) d = { pick: cloud[cloud.length - 1], web: false, reason: rule };
      else { try { d = await routeQuestion(history, controller.signal, options); } catch (e) { if (e.name === 'AbortError') throw e; d = { pick: cloud[cloud.length - 1], web: false, reason: 'the local model did not respond' }; } }
      if (d.web && S.saveWeb && !toolsOk(d.pick.prov)) { const alt = cloud.find(o => toolsOk(o.prov) && o.tier >= d.pick.tier) || cloud.find(o => toolsOk(o.prov)); if (alt) d.pick = alt; }
      routed = true;
      if (PROVIDERS[d.pick.prov].onDevice) { prov = d.pick.prov; model = routerModel(); st.label = 'Answered by your local model'; S.saved.local++; }
      else {
        prov = d.pick.prov; model = d.pick.model; level = tierOf(model);
        st.label = `Sent to ${modelName(prov, model)}${prov !== S.provider ? ` (${PROVIDERS[prov].name})` : ''}`; routeWeb = d.web && S.saveWeb && toolsOk(prov);
        if (routeWeb && !S.webSearch && !S.research) st.label += ', with web search';
        S.saved.frontier++;
      }
      st.reason = d.reason; st.done = true; msg.provider = prov; msg.model = model; msg.routed = PROVIDERS[d.pick.prov].onDevice ? 'local' : 'cloud'; saveSettings(); queue();
    }
    // Extreme saving: the local model shortens the earlier conversation, so the cloud model reads notes instead of the whole history.
    let sendChat = chat, lean = false;
    if (S.saveTokens && S.saveExtreme && !PROVIDERS[prov].onDevice && ready('local') && routerModel()) {
      lean = true;
      const st = step({ t: 'route', label: 'Shortening the conversation on your computer', reason: '' });
      try {
        const cut = await shortenHistory(chat, history, controller.signal);
        if (cut && cut.messages) { sendChat = { ...chat, messages: cut.messages }; st.label = 'Shortened the conversation on your computer'; st.reason = `about ${cut.before.toLocaleString()} → ${cut.after.toLocaleString()} tokens`; S.saved.trimmed = (S.saved.trimmed || 0) + Math.max(0, cut.before - cut.after); saveSettings(); }
        else if (cut && cut.why === 'longer') { st.label = 'Sent in full'; st.reason = 'the notes would not be shorter'; }
        else { st.label = 'Sent as it is'; st.reason = 'too short to shorten'; }
      } catch (e) { if (e.name === 'AbortError') throw e; st.label = 'Sent in full'; st.reason = 'the local model could not shorten it'; }
      st.done = true; queue();
    }
    const web = toolsOk(prov) && (S.webSearch || S.research || routeWeb), conns = toolsOk(prov) ? S.connectors.filter(c => c.on && c.url) : [];
    if (!routed && !toolsOk(prov) && (S.webSearch || S.research || S.connectors.some(c => c.on))) toast('Web search and connectors work with Anthropic and OpenAI models. This reply is written without them.');
    // Privacy mask: find names with the local model, then replace private values before anything leaves this device.
    if (maskOn(chat, prov)) {
      const st = maskSt = step({ t: 'route', label: 'Masking private values', reason: '' });
      const say = t => { st.reason = t; queue(); };
      // The local model reads what it has not read yet of all that goes out (features/mask.js readForNames): every
      // message, also of the earlier turns that stayed on this computer, and what is sent in their place when the
      // conversation was shortened; your own instructions, what is remembered, those of the project and of the agents
      // (mine); the work plan, the canvas and what the model is told of the Computer (the name and the notes of its
      // environment are the user's own words); and the files. A PDF is read on this device first, so that it can be read
      // for names.
      const msgs = [...new Set([...chat.messages, ...sendChat.messages])];
      // A file kept on the Sleutel server that the newest message cannot do without and that could not be fetched stops
      // the reply here, with the error that says why (core/stored.js cannotSend).
      try { sendChat = await maskFiles(chat, sendChat, say, controller.signal); }
      catch (e) { if (e.fileKind) { Object.assign(st, { label: 'Nothing was sent', reason: 'a file could not be fetched from the Sleutel server', done: true }); queue(); } throw e; }
      // PDFs read on your device: only when one went as the text read from it, not as the line that says why it could not be read
      const hadFiles = sendChat.messages.some(m => (m.content || []).some(b => b.type === 'text' && b.fileName && /^<file name="[^"]*" note="PDF text read on the user's device/.test(b.text || '')));
      const mine = [...ownTexts(chat), ...(S.council.on && !opts.noCouncil ? agentTexts() : [])];
      const texts = [opts.planNote && chat.plan ? planWords(chat.plan) : '', ...(chat.canvas && chat.canvas.open ? canvasWords(chat) : []),
        sandboxReady(chat, prov) && !opts.noTools ? sandboxHint(chat) : ''];
      // When the local model did not read all of it, nothing goes out: the step and the error say why, with Retry.
      let note;
      try { note = await readForNames(chat, controller.signal, { msgs, mine, texts, files: true, say }); }
      catch (e) { heldStep(st, e); queue(); throw e; }
      // The reply comes back with placeholders for the names the mask knows, so it is not read for names; unless the
      // local model left something unread, so that the service may have seen a name and written it back (and see below).
      msg.masked = !note;
      const before = maskCount(chat);
      sendChat.messages.forEach(m => { if (!m.pending) maskText(chat, plainText(m)); (m.content || []).forEach(b => { if (b.type === 'text' && b.fileName) maskText(chat, b.text); }); });
      [...mine, ...texts].forEach(t => maskText(chat, t));             // what goes along counts too: a name in what is remembered is masked as well
      const now = maskCount(chat);
      const held = sendChat.messages.reduce((n, m) => n + (m.content || []).filter(b => b.type === 'text' && /was not sent: the privacy mask/.test(b.text || '')).length, 0);
      // What cannot be masked is said in one line: a connector answers the service directly, dictation went out as sound.
      const dictated = { browser: "your browser's speech service", openai: 'OpenAI' }[(history[history.length - 1] || {}).dictated];
      // Said again once the instructions are masked too (below), with what is in them by then: what the agents said, the
      // passages of the project's files, the canvas. Then with the connectors that actually go.
      sayMask = (now, connectors) => {
        st.label = maskLabel(now, note);
        st.reason = [now > before ? `${now - before} new` : '', hadFiles ? 'PDFs read on your device' : '', held ? `${held} file${held === 1 ? '' : 's'} not sent` : '', note,
          connectors ? 'what your connectors return is not masked' : '', dictated ? `what you dictated went to ${dictated} as sound and was not masked` : ''].filter(Boolean).join(', ');
      };
      sayMask(now, conns.length);
      st.done = true; queue();
    }
    // A message too large for one request still goes (sandbox/fit.js): what came with earlier messages is left out first,
    // a PDF goes as the text read from it, and a file that is too large goes in part, the whole of it on the computer
    // when the model can run commands. A step says what was changed. A local model on this computer is not asked this.
    const computer = sandboxReady(chat, prov) && !opts.noTools, masking = maskOn(chat, prov);
    // The files are on the computer only when a sandbox is switched on: a paired device gets none (sandbox/tool.js). The
    // offer of the reply is asked first, so that a sandbox that is back after the server said it had none takes them
    // whole, and one that does not answer now takes none (sandbox/tool.js filesGoTo).
    const offer = computer ? await sandboxOffer(chat, prov, model) : null;
    const filesThere = computer && filesGoTo(chat, offer);
    let fitSize = 0, fitSt = null, fitSaid = null;
    const fitSay = said => { if (!fitSt) fitSt = step({ t: 'route', label: 'Made smaller to send it in one request', reason: '' }); fitSaid = mergeSaid(fitSaid, said); fitSt.reason = noteOf(fitSaid); fitSt.done = true; queue(); };
    if (!PROVIDERS[prov].onDevice) {
      const f = await fitRequest(sendChat, { computer: filesThere, masked: masking, signal: controller.signal });
      fitSize = f.size; if (f.note) { sendChat = f.chat; fitSay(f.said); }
    }
    // The files kept on the Sleutel server that go along get their bytes back (core/stored.js withBytes). A step says
    // so when that takes a while, and which files of earlier messages could not be fetched and were left out.
    let fetchSt = null;
    const slowFetch = setTimeout(() => { fetchSt = step({ t: 'route', label: 'Fetching the attached files from the Sleutel server', reason: '' }); }, 1000);
    try {
      const got = await withBytes(sendChat, { masked: masking, signal: controller.signal });
      // A file back from the server can weigh more in the request than fitRequest reckoned without it (in the JSON a line
      // end or a quote of a text takes two characters): with every file as it is now, the request is made to fit again.
      if (got.chat !== sendChat && !PROVIDERS[prov].onDevice) {
        const f = await fitRequest(got.chat, { computer: filesThere, masked: masking, signal: controller.signal });
        fitSize = f.size; if (f.note) { got.chat = f.chat; fitSay(f.said); }
      }
      sendChat = got.chat;
      if (got.lost.length) { fetchSt = fetchSt || step({ t: 'route', label: '', reason: '' }); fetchSt.label = 'Sent without files of earlier messages'; fetchSt.reason = `${got.lost.join(', ')}: could not be fetched from the Sleutel server`; }
      else if (fetchSt) fetchSt.label = 'Fetched the attached files from the Sleutel server';
    } catch (e) { if (fetchSt) fetchSt.label = 'Could not fetch the attached files from the Sleutel server'; throw e; }
    finally { clearTimeout(slowFetch); if (fetchSt) { fetchSt.done = true; queue(); } }
    const councilNote = S.council.on && !opts.noCouncil ? await runCouncil(chat, sendChat, step, queue, controller.signal) : '';
    const own = systemText(chat, lean, plainText(history[history.length - 1] || { content: [] }));
    const canvas = chat.canvas && chat.canvas.open ? canvasNote(chat) : '';
    let sys = own;
    if (councilNote) sys = [sys, councilNote].filter(Boolean).join('\n\n');
    if (opts.planNote) sys = [sys, opts.planNote].filter(Boolean).join('\n\n');
    if (canvas) sys = [sys, canvas].filter(Boolean).join('\n\n');
    const kbNote = await knowledgeNote(chat, history, step, queue, prov, controller.signal); if (kbNote) sys = [sys, kbNote].join('\n\n');
    const memory = S.memory.on && !chat.private && !opts.planNote;
    if (memory) sys = [sys, MEMORY_HINT].join('\n\n');
    if (S.compare.on && !opts.planNote && !opts.noCompare) startCompare(chat, msg, sendChat, sys, prov, model, controller.signal);
    // The note for this message: what the agents said, the step of the work plan, the canvas and the passages of the
    // project's files change with every message. For a service that caches the beginning of a request (a format with
    // noteApart: Claude) they go with the question, after the person's words (ctx.turn), so that the instructions stay
    // the same from turn to turn; the others have them in the instructions, as before. Compare gets them so either way.
    // The hint about memory stays in those instructions while a work plan runs, so that they are the same before, during
    // and after the plan; that a step adds no block of memory, as before, its note says.
    let turn = '';
    if (formatFor(PROVIDERS[prov], { searches: web ? 1 : 0, connectors: conns }).noteApart) {
      const remember = S.memory.on && !chat.private, step = opts.planNote && remember ? `${opts.planNote}\n${PLAN_NO_MEMORY}` : opts.planNote;
      const notes = [councilNote, step, canvas, kbNote].filter(Boolean);
      if (notes.length) turn = [TURN_LEAD, ...notes].join('\n\n');
      sys = remember ? [own, MEMORY_HINT].join('\n\n') : own;
    }
    // Under the mask the note is masked with the question it goes with (ctx.mask); it is counted here, with the instructions.
    if (maskOn(chat, prov)) { sys = [maskText(chat, sys), MASK_HINT].filter(Boolean).join('\n\n'); if (turn) maskText(chat, turn); }
    // The computers this reply may run commands on, with what the model is told of them and its tool, as they are
    // switched on now (sandbox/tool.js sandboxOffer, masked there under the privacy mask); the reply keeps which.
    if (offer) { sys = [sys, offer.hint].filter(Boolean).join('\n\n'); if (offer.multi) msg.computers = offer.keys; }
    // From here the request format of the service does the talking (chat/formats): it writes the requests of every
    // round of this reply, reads what comes back and reports it to "reply".
    const effort = routed ? capEffort(S.effort, level) : S.effort;      // a reply the local model writes keeps level 3, which caps nothing
    let tools = offer ? offer.tools : [];               // the offer says which tools go (sandbox/tool.js offerNow)
    // A reply with the screen of a paired device clears old tool results at the service (Claude: sandbox/tool.js
    // offer.clearing); the other formats leave out what they do not know.
    let clear = offer && offer.clearing ? offer.clearing() : null;
    // The tokens of the reply so far: in, out, and what of the input was read from a cache and written to it (cr, cw),
    // kept only when there was any. On a model that costs more for a long prompt, the prompt of the largest request is
    // kept as top when it was that long (core/prices.js longPrompt): in grows by the prompt of each request.
    const reply = { text: t => { msg.content[0].text += t; more(); }, step, repaint: queue, source: addSource,
      usage: (tin, tout, kinds = {}) => {
        largest = Math.max(largest, tin - msg.usage.in); msg.usage.in = tin; msg.usage.out = tout;
        for (const k of ['cr', 'cw']) if (kinds[k] > 0) msg.usage[k] = kinds[k]; else delete msg.usage[k];
      }, stop: reason => { msg.stopReason = reason; } };
    // A reply that can use a paired device sends neither web search nor connectors (design device-control 2.6): both run
    // at the service within the turn, where no question of Sleutel's can stop them, and either can carry what came from
    // the device out, or instructions in. Research mode and the choice of the token-saving router lose it too. A step
    // says so, with the words of only what was on. What a device gave in an earlier reply is in the chat too, also once
    // the device is switched off or the reply gets no tools (the model reads the whole chat): the same holds then.
    const usable = offer && Array.isArray(offer.devices) ? offer.devices.map(k => offer.shown[offer.keys.indexOf(k)]) : [];
    const devices = usable.length ? usable : devicesRead(chat, msg);
    if (devices.length && (web || conns.length)) {
      const named = devices.map(n => `“${n}”`), list = named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}` : named[0];
      const why = `because ${usable.length ? 'it can use' : 'this chat read from'} your device${devices.length > 1 ? 's' : ''} ${list}`;
      const research = web && S.research;
      step({ t: 'route', done: true, label: research ? `Research mode searches nothing in this reply${conns.length ? ', and connectors are off' : ''}`
        : `${web && conns.length ? 'Web search and connectors are' : web ? 'Web search is' : 'Connectors are'} off in this reply`,
      reason: research ? `${why}. ${usable.length ? 'Switch the device off for research.' : 'Start a new chat for research.'}` : why });
      if (routeSt && routeWeb) routeSt.label = routeSt.label.replace(/, with web search$/, '');
      if (maskSt && conns.length) maskSt.reason = maskSt.reason.replace(/^what your connectors return is not masked(, )?|, what your connectors return is not masked/, '');
      // Research mode told the model to search the web; it is told that it cannot here, so that it does not try another way.
      if (research) sys = [sys, usable.length ? 'Web search is off in this reply, because it can use the user\'s own device. Do not try to search the web in another way; answer with what you know, and tell the user that research mode searches nothing while a device is switched on.'
        : 'Web search is off in this reply, because this chat read from the user\'s own device. Do not try to search the web in another way; answer with what you know, and tell the user that research mode searches nothing in a chat that read from their device, and that a new chat can.'].join('\n\n');
      queue();
    }
    const searches = web && !devices.length ? (S.research ? 20 : lean ? 3 : 5) : 0, connectors = devices.length ? [] : conns.map(c => ({ name: c.name, url: c.url, token: c.token }));
    // The step of the mask counts all that goes out: also a value found only in the instructions, masked above.
    if (sayMask) { sayMask(maskCount(chat), connectors.length); queue(); }
    await settle(prov);                // Claude: whether and how this site offers it is known before the first call
    const format = formatFor(PROVIDERS[prov], { searches, connectors });
    // A format that turns out to keep the note in its instructions gets it there (no service of today does).
    if (turn && !format.noteApart) { sys = [sys, maskOn(chat, prov) ? maskText(chat, turn) : turn].join('\n\n'); turn = ''; }
    const since = askedAt.has(chat.id) ? Date.now() - askedAt.get(chat.id) : Infinity;
    const startWire = () => format.start({ provider: PROVIDERS[prov], base: baseOf(prov), headers: headers(prov, keyOf(prov)), model, messages: sendChat.messages,
      // What the model received is noted for the panel of what the chat hides (features/mask.js openMaskPanel), as sent.
      mask: part => { if (maskOn(chat, prov)) noteSent(chat, sys); return maskMessages(chat, prov, part); }, unmask: t => unmaskText(chat, t), system: sys, turn, since, searches, connectors, tools, clear, maxTokens: S.maxTokens, reply });
    let wire = startWire();
    // Not every model knows every effort level. Try the full request first, then simpler ones, and remember what worked.
    let tries = wire.variants(effort);
    const okKey = `${format.id}:${model}:${effort}`;
    let vi = Math.min(S.effortOk[okKey] || 0, tries.length - 1), firstRound = true, refits = 0;
    // The request of a round, under the signal of its attempt (below). dog is the watchdog of that attempt: the request is
    // made smaller on this device after a 413 or a refusal for its length, which is no silence of the service, so it is
    // told before and after.
    // A request the service refuses as longer than the model takes, as the service says in a form meant for programs
    // (chat/too-long.js), goes again made smaller, as after a 413: in the first round, at most twice in a reply. Claude by
    // as much as count_tokens says it was over the model's context window (max_input_tokens, from the list of models;
    // where the list did not say, the window is not known), asked with what the refused request held, as it went;
    // OpenAI and the chat-completions kinds by half. When the count finds it within the window, or nothing more can be
    // left out, the error stands with the service's words. On the site's road to Claude a redirect is not followed
    // (chat/api.js onRoad): it is the sign-in page of a sign-in that ran out.
    const open = async (signal, dog) => {
      for (;; vi++) {
        const body = wire.body(tries[vi]);
        const res = await fetch(wire.url, { method: 'POST', headers: wire.headers, body: JSON.stringify(body), signal, ...onRoad(prov) });
        if (res.ok) { askedAt.set(chat.id, Date.now()); return res; }
        const said = res.status === 400 ? await res.clone().json().catch(() => null) : null;
        const err = await apiError(res, prov);
        // A first request refused for what the screen of a paired device added (Claude's computer toolset, or the clearing
        // of old results) goes again without it (sandbox/tool.js offer.refusedBy): a wrong guess costs one request.
        const fell = firstRound && offer && offer.refusedBy ? offer.refusedBy(res.status, err.message, model) : null;
        if (fell) {
          if (fell.hint) sys = sys.split(fell.hint[0]).join(fell.hint[1]);
          tools = offer.tools; clear = offer.clearing();
          dog.poke(); wire = startWire(); tries = wire.variants(effort); vi = Math.min(vi, tries.length - 1); vi--; continue;
        }
        // Too large for the service, or for a site on the way that takes less: made smaller again, to half of what went,
        // before the reply starts. When nothing more can be left out, the error stands.
        if (err.status === 413 && firstRound && fitSize > 2e4) {
          dog.poke();
          const f = await fitRequest(sendChat, { limit: Math.floor(fitSize / 2), computer: filesThere, masked: masking });
          dog.poke();
          fitSize = f.size > fitSize / 2 ? 0 : f.size;
          if (f.note) { sendChat = f.chat; wire = startWire(); tries = wire.variants(effort); vi = Math.min(vi, tries.length - 1); fitSay(f.said); vi--; continue; }
        }
        const how = firstRound && refits < 2 && !PROVIDERS[prov].onDevice ? tooLongOf(format.id, res.status, said) : '';
        if (how) {
          dog.poke();
          let limit = 0;
          if (how === 'half') limit = Math.floor(fitSize / 2);
          else if (fitSize > 0 && maxInputOf(prov, model)) {
            const counted = await fetch(wire.url + '/count_tokens', { method: 'POST', headers: wire.headers, body: JSON.stringify(countBody(body)), signal, ...onRoad(prov) })
              .then(r => r.ok ? r.json() : null).catch(e => { if (controller.signal.aborted) throw e; return null; });
            limit = smallerFor(fitSize, counted && counted.input_tokens, maxInputOf(prov, model));
          }
          dog.poke();
          if (limit) {
            const f = await fitRequest(sendChat, { limit, computer: filesThere, masked: masking, signal: controller.signal });
            dog.poke();
            // A request that could not be made as small as that goes once more; a refusal of it then stands.
            if (f.note && f.size < fitSize) {
              refits = f.size > limit ? 2 : refits + 1; fitSize = f.size;
              sendChat = f.chat; wire = startWire(); tries = wire.variants(effort); vi = Math.min(vi, tries.length - 1); fitSay(f.said); vi--; continue;
            }
          }
        }
        if (vi >= tries.length - 1 || (res.status !== 400 && res.status !== 422) || !VARIANT.test(err.message)) throw err;
      }
    };

    msg.usage = { in: 0, out: 0 }; largest = 0;
    // A round whose stream did not end whole costs that round, not the reply: it is asked for again as it was (the same
    // body; the rounds before it stay as they were answered). A busy service (busy: 429, 503, 529) after a wait, at most
    // three times; a lost connection, a stream that ended early or one that went silent (drops) twice more. Both count
    // per round. The commands a round asks for run only once it ended whole, after this (sandboxCalls), so a round that
    // is asked again never ran one; once they ran, their results go to the next round, which is never this one again.
    // A turn that paused (a long search turn) is taken up again up to PATIENCE.pauses times; rounds of tools and rounds
    // asked again do not count. At the limit the reply ends with what it has and says so, with Continue.
    // best: the furthest the reply came in a try of this round that was taken back (back()). When the reply ends with an
    // error or a Stop before a try of the round ended whole, it keeps those words, with Continue (chat/cutoff.js), rather
    // than the fewer of the try it ended in; the steps stay as taken back. Not after a try that ran a tool the service
    // runs itself (toolRan, below): what that try wrote says what the tool did, and stays. A round that ends whole
    // forgets them.
    // waited: a request went again after a wait while the device was offline, which is not one of the tries counted.
    let drops = 0, busy = 0, toolRounds = 0, pauses = 0, best = '', waited = false;
    const patience = PROVIDERS[prov].onDevice ? PATIENCE.silent.local : PATIENCE.silent[format.id];
    const secsOf = ms => ms % 1000 ? +(ms / 1000).toFixed(1) : ms / 1000;
    for (let round = 0; ; round++) {
      const textBefore = msg.content[0].text, stepsBefore = msg.steps.length, t0 = Date.now();
      let started = false;                                  // whether this request reached the service at all
      let whole = false, again = false;                     // this try ended whole; or it is asked again
      // Each attempt has a signal of its own, which Stop aborts as well, and a watchdog: when nothing comes for the time
      // of its format (from before the request goes, so a service that never answers counts too), the attempt is ended.
      const attempt = new AbortController(), follow = () => attempt.abort();
      if (controller.signal.aborted) attempt.abort(); else controller.signal.addEventListener('abort', follow, { once: true });
      let silentFor = 0;
      const dog = silence(patience, () => { silentFor = Math.round(patience / 1000); attempt.abort(); });
      try {
        const res = await open(attempt.signal, dog); started = true; firstRound = false;
        if (round === 0) {
          if (S.effortOk[okKey] !== vi) { S.effortOk[okKey] = vi; saveSettings(); }
          msg.effort = tries[vi].effort;
        }
        await readEvents(res.body, ev => wire.read(ev), dog.poke);
        if (!wire.complete() && !controller.signal.aborted) throw Object.assign(new Error('The stream ended before the reply was finished.'), { name: 'TypeError' });
        whole = true;
      } catch (err) {
        dog.stop();
        if (controller.signal.aborted) throw err;           // Stop, also when it came with a silence
        // A silence is a lost connection, also when the request never got an answer at all.
        const e = silentFor ? Object.assign(new Error(`No answer for ${silentFor} s`), { name: 'TypeError', silent: silentFor }) : err;
        // A tool that the service runs itself (a connector, a tool other than web search) may already have done what it
        // does in this round: the round is not asked again, and the error ends the reply with what it wrote.
        const toolRan = msg.steps.slice(stepsBefore).some(st => st.t === 'tool');
        const back = () => { if (msg.content[0].text.length > best.length) best = msg.content[0].text; msg.content[0].text = textBefore; msg.steps.length = stepsBefore; delete msg.stopReason; wire.rewind(); };
        if (busyOf(e) && !toolRan) {
          const wait = busyWait(e, busy);
          if (wait == null) throw e;
          back();
          // The site's own 503 (it could not read its file of limits or the month's use just now, chat/api.js siteSays)
          // names the site and what it could not read, its own 429s its limit of messages a minute or its hold of answers
          // at once, and a page of the site instead of an answer (e.page, nginx while the API restarts) the site: Anthropic
          // may never have been asked.
          const own = siteSays(e, prov), secs = secsOf(wait), n = busy + 2;
          const why = own && (e.status === 429 ? (PER_MINUTE.test(e.message) ? 'This site lets only so many messages to Claude through in a minute.' : e.message.replace(/ Wait for one to finish, then try again\.$/, ''))
            : e.message.replace(/ Try again in a moment\.$/, ''));
          const st = step(own ? { t: 'route', label: 'This site is trying again', reason: `${why} Waiting ${secs} s, attempt ${n} of 4` }
            : e.page ? { t: 'route', label: 'This site is trying again', reason: `This site answered ${e.status}; waiting ${secs} s, attempt ${n} of 4` }
            : { t: 'route', label: 'The service is busy, trying again', reason: `${PROVIDERS[prov].name} answered ${e.status}; waiting ${secs} s, attempt ${n} of 4` });
          await pause(wait, controller.signal);
          st.done = true; queue(); busy++;
          again = true; round--; continue;
        }
        // A sign-in to this site that ran out (chat/api.js apiError, e.auth) is no connection that dropped: asking again
        // meets the same sign-in page, so the reply says it at once.
        const dropped = e.silent != null || (!e.auth && e.name !== 'AbortError' && !e.status && (e.name === 'TypeError' || /network|fetch|terminated|load failed|connection|stream|ended/i.test(e.message || '')));
        if (!dropped) throw e;
        const secs = Math.round((Date.now() - t0) / 1000);
        if (toolRan) { e.dropped = secs; e.toolRan = true; throw e; }
        // A request that did not reach the service goes once more. When that one does not either, the service cannot
        // be reached, and explain() says that instead of a connection that broke off. On a device that is offline no
        // connection was made, so no step says that one dropped: it waits as long, and goes again only when the device
        // is back online by then (a phone between two networks, a laptop just awake); otherwise explain() says it is
        // offline. A Stop during that wait stops the reply, as no request went. That wait is not one of the tries the
        // steps count: a request that then breaks off says attempt 2, as on a device that was online.
        if (!started && e.silent == null && (drops >= 1 || waited)) throw e;
        if (!started && e.silent == null && typeof navigator !== 'undefined' && navigator.onLine === false) {
          await pause(1500, controller.signal);
          if (navigator.onLine === false) throw e;
          waited = true; back();
          again = true; round--; continue;
        }
        if (drops >= 2) { e.dropped = secs; throw e; }
        drops++; back();
        // At work while it waits, as the busy step: a Stop meanwhile marks it stopped (the finally below), as no request went.
        const st = step(e.silent != null ? { t: 'route', label: `No answer for ${e.silent} s, trying again`, reason: `attempt ${drops + 1} of 3` }
          : { t: 'route', label: 'The connection dropped, trying again', reason: `after ${secs} s, attempt ${drops + 1} of 3` });
        await pause(1500 * drops, controller.signal);
        st.done = true; queue();
        again = true; round--; continue;
      } finally {
        dog.stop(); controller.signal.removeEventListener('abort', follow);
        if (!whole && !again && best.length > msg.content[0].text.length && !msg.steps.slice(stepsBefore).some(st => st.t === 'tool')) msg.content[0].text = best;
      }
      best = '';
      // The model may ask for the tools it was offered: run them, hand the results over and let it go on.
      const calls = tools.length ? wire.calls() : [];
      if (calls.length) {
        toolRounds++;
        const most = roundsFor(offer), limit = toolRounds > most;
        const results = await sandboxCalls(chat, prov, calls, offer, controller.signal, queue, msg, { limit });
        wire.answer(calls, results, msg.content[0].text.slice(textBefore.length));
        delete msg.stopReason; drops = busy = 0; waited = false;
        if (msg.content[0].text && !/\n\n$/.test(msg.content[0].text)) msg.content[0].text += '\n\n';
        keepSoFar(chat);
        if (limit && toolRounds > most + 1) break;
        continue;
      }
      // A long search turn can pause; hand the work so far back and let the model continue.
      if (wire.paused() && pauses < PATIENCE.pauses) { pauses++; wire.resume(); delete msg.stopReason; drops = busy = 0; waited = false; continue; }
      break;
    }
  } catch (e) {
    if (e.name === 'AbortError') msg.stopped = true; else msg.error = explain(e, prov);
  } finally {
    clearInterval(keeper);
    clearTimeout(timer); timer = 0;
    if (raf) cancelAnimationFrame(raf);
    $('thread').setAttribute('aria-busy', 'false');
    if (chat.maskMap) { msg.content.forEach(b => { if (b.text) b.text = unmaskText(chat, b.text); }); if (msg.reasoning) msg.reasoning = unmaskText(chat, msg.reasoning); (msg.steps || []).forEach(st => { if (st.text) st.text = unmaskText(chat, st.text); }); }
    delete msg.toJSON; delete msg.pending; delete msg.unfinished; app.streaming = null; chat.updatedAt = Date.now();
    // What else went out on the way (passages of project files, what a command printed, what an agent said) may have
    // been left unread too: then the reply is read for names after all.
    if (msg.masked && !readAll(controller.signal)) msg.masked = false;
    try { memoryAfter(chat, msg, { step: !!opts.planNote }); } catch {}
    // A step still at work when the reply was stopped says so.
    msg.steps.forEach(st => { if (msg.stopped && !st.done && st.t === 'route') st.stopped = true; st.done = true; }); if (!msg.steps.length) delete msg.steps; if (!msg.sources.length) delete msg.sources;
    if (msg.usage && !msg.usage.in && !msg.usage.out) delete msg.usage;
    if (msg.usage && longPrompt(msg.model) && largest > longPrompt(msg.model)) msg.usage.top = largest;
    if (msg.usage) addSpend(msg.provider || prov, msg.model || model, msg.usage);
    saveChats();
    const stick = nearBottom();
    // A chat that was deleted or left (a private one) while its reply was written is not drawn again: the send button
    // is set back on its own.
    heard = $('replyNews') ? $('replyNews').textContent : '';
    if (app.chats.includes(chat)) { renderAll(); if (stick) toBottom(); } else syncSend();
  }
  if (app.currentId === chat.id && app.chats.includes(chat)) replyNews(chat, msg, heard);
  if (S.voice && S.voice.autoRead && !msg.error && !msg.stopped && answerOf(msg) && app.currentId === chat.id) speak(msg, true);
  if (!chat.titled && !msg.error && answerOf(msg) && app.chats.includes(chat)) nameChat(chat);
  emit('reply-done', chat.id);           // last, so that what hears it comes after the rest of the reply
}
// What a screen reader is told once a reply in the open chat has ended, in #replyNews, the status line outside the thread
// (index.html): the thread itself is no live region, as it is drawn anew whole when a chat opens. 'Reply finished: ' and
// the start of the reply as it is drawn (its text, spaces joined, at most NEWS_MOST characters), 'Reply stopped.' after a
// Stop, or 'Reply failed. ' and the words of the note under it. The news of steps and of the question of a command
// (ui/steps.js, sandbox/tool.js) use the same line; what the last drawing of the reply told there goes first, in the same
// words: set in the same moment, only the last words of the line would be said. A discussion of agents that a final reply
// follows is said in the one line of its end: 'Reply finished after 3 agents discussed in 2 rounds: …' (ui/steps.js
// endedNews, the agents line as ui/step-lines.js writes it). Nothing is stored or sent.
const NEWS_MOST = 300, NOT_READ = 'button, .code-head, .code-tools, .katex, .sr, [hidden], [aria-hidden="true"], script, style';
const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, tr, td, th, dt, dd, div, br';
function shownText(root) {
  let out = '';
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    { acceptNode: n => n.nodeType === 1 && n.matches(NOT_READ) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  for (let n = walk.nextNode(); n && out.length < 4 * NEWS_MOST; n = walk.nextNode()) out += n.nodeType === 3 ? n.data : n.matches(BLOCK) ? ' ' : '';
  return out;
}
function replyNews(chat, msg, heard = '') {
  const line = $('replyNews'), box = $('thread').children[chat.messages.indexOf(msg)];
  if (!line) return;
  const told = line.textContent;
  let words;
  if (msg.stopped) words = 'Reply stopped.';
  else if (msg.error) { const note = box && box.querySelector('.msg-error'); words = 'Reply failed. ' + ((note && note.textContent.trim()) || msg.error); }
  else {
    const prose = box && (box._prose || box.querySelector(':scope > .prose'));
    const text = (prose ? shownText(prose) : answerOf(msg)).replace(/\s+/g, ' ').trim(), agents = endedNews(msg);
    const end = agents ? `Reply finished after ${agents.replace(/[.…]$/, '')}` : 'Reply finished';
    words = !text ? end + '.' : end + ': ' + (text.length > NEWS_MOST ? text.slice(0, NEWS_MOST).trimEnd() + '…' : text);
  }
  if (told && told !== heard) words = told.replace(/[.…]?$/, '.') + ' ' + words;
  tellNews(chat.id, words);
}
// Puts words in the status line for the chat shown (chatId): the end of a reply (replyNews), how a Python run of a reply
// ended (features/python.js), and the like. The same words as the line holds are put in a moment after it was emptied,
// so that they are said again. What the line says, whoever put it there (the question of a command, sandbox/tool.js, too),
// stays only while the thread shows the chat it was said of (ui/thread.js sets its data-chat): it goes when another chat
// or the start screen is drawn there, so that nothing of a private chat that was left stays in the page, and at a lock and
// a sign-out, when the page forgets what it drew (ui/message.js).
let newsChat = null, newsTimer = 0, newsWatch = null, newsShown = null;
function watchNews() {
  const th = $('thread');
  if (newsWatch || !th) return;
  newsShown = th.dataset.chat || '';
  newsWatch = new MutationObserver(() => { const now = th.dataset.chat || ''; if (now !== newsShown) { newsShown = now; quietNews(); } });
  newsWatch.observe(th, { attributes: true, attributeFilter: ['data-chat'] });
}
if (typeof document !== 'undefined') watchNews();
export function tellNews(chatId, words) {
  const line = $('replyNews'), th = $('thread');
  if (!line || !th || !words) return;
  watchNews();
  newsShown = th.dataset.chat || '';
  clearTimeout(newsTimer); newsTimer = 0; newsChat = chatId;
  if (line.textContent !== words) { line.textContent = words; return; }
  line.textContent = '';
  newsTimer = setTimeout(() => { newsTimer = 0; if (newsChat === chatId && !line.textContent) line.textContent = words; }, 100);
}
function quietNews() {
  clearTimeout(newsTimer); newsTimer = 0; newsChat = null;
  const line = $('replyNews');
  if (line) line.textContent = '';
}
on('keys-emptied', quietNews);
on('leaving', quietNews);
// The reply m in a chat as the chat holds it now: m itself, or the copy of it that Retry or a switch of versions keeps in
// the versions of its answer (chat/versions.js stripV keeps the same blocks); null when it is no longer there.
function replyIn(chat, m) {
  let found = null;
  const look = list => {
    for (const x of Array.isArray(list) ? list : []) {
      if (found) return;
      if (!x || typeof x !== 'object') continue;
      if (x === m || x.content === m.content) { found = x; return; }
      if (Array.isArray(x.versions)) x.versions.forEach(look);
    }
  };
  look(chat.messages);
  return found;
}
async function nameChat(chat) {
  chat.titled = true;
  // A branch keeps its name, which says where it came from: the model would name it after the first message, as the
  // chat it came from was named.
  if (!S.autoTitle || chat.branchOf) { saveChats(); return; }
  // While its title is being made the chat is busy (core/app.js holdChat): a newer copy from another device waits until
  // the title is there, and is then merged with it.
  const id = chat.id, was = chat.title, release = holdChat(id, 'title');
  try {
    const last = chat.messages[chat.messages.length - 1], p = last.provider || S.provider, P = PROVIDERS[p];
    if (!ready(p)) return;
    const small = (modelList(p).find(m => P.small.test(m.id)) || { id: last.model }).id;
    const first = (maskOn(chat, p) ? maskText(chat, plainText(chat.messages[0])) : plainText(chat.messages[0])).slice(0, 1200) || 'A conversation about attached files';
    const reply = (maskOn(chat, p) ? maskText(chat, answerOf(last)) : answerOf(last)).slice(0, 600);
    const sys = 'You name conversations. Reply with a title of 2 to 6 words in the same language as the user message. No quotes, no final punctuation, nothing else.';
    const question = `User message:\n${first}\n\nStart of the reply:\n${reply}\n\nTitle:`;
    const { text, usage } = await ask(p, { model: small, system: sys, text: question, room: 30, quick: true });
    if (usage) addSpend(p, small, usage);                    // the name is a request of its own, and costs as one
    // The name goes on the chat as it is now, found by its id: it may have been deleted meanwhile.
    const c = app.chats.find(x => x.id === id);
    // The reply the chat was named after keeps what the name took, for what the chat cost (core/prices.js chatCost). It is
    // found as the chat holds it now: Retry may have made it an earlier version meanwhile, a copy with the same blocks.
    const holder = c && usage && (usage.in || usage.out) ? replyIn(c, last) : null;
    if (holder) holder.titleUsage = { provider: p, model: small, in: usage.in || 0, out: usage.out || 0, ...(usage.cr > 0 ? { cr: usage.cr } : {}), ...(usage.cw > 0 ? { cw: usage.cw } : {}) };
    // The first line of the answer, without the quotes and the full stop around it.
    const t = text.trim().split('\n')[0].trim().replace(/^["'“”]+|["'“”.]+$/g, '').slice(0, 70);
    // A name given by hand while the model was thinking of one is kept.
    if (t && c && c.title === was) {
      c.title = unmaskText(c, t); saveChats(); renderList();
      // The bar above the conversation shows the name when this chat is the one on screen; another chat may be open by
      // now, a private one too.
      if (app.currentId === id) paintTop();
    }
  } catch {} finally { saveChats(); release(); }
}
