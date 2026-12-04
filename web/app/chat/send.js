// Sending a message and writing the reply. A reply is a turn (chat/turn.js): the steps that the features give
// prepare it, write its system text and finish it, in the order main.js lists them (configureSend), and the
// format of the service does the talking (chat/talk.js). This module knows no feature and no screen.
import { uid } from '../core/dom.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { current, plainText, projectById } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { explain } from './api.js';
import { talk } from './talk.js';
import { setTools } from './tools.js';
import { runTurn } from './turn.js';
import { stripV, tailFrom } from './versions.js';

// Until main.js hands them over, a reply has no steps, hides nothing and is painted nowhere.
const OPEN = { hide: (chat, prov, text) => text, hideRequest: (chat, prov, part) => part, reveal: (chat, text) => text };
const UNSEEN = { start() {}, changed() {}, done() {}, versioned() {} };
let parts = { takeover: [], prepare: [], system: [], finish: [], after: [], privacy: OPEN, view: UNSEEN };

// What main.js hands over:
//   takeover   chat => false, or the promise of an answer given another way (a work plan)
//   prepare, system, finish, after   the steps of a reply, in their order (chat/turn.js)
//   tools      the tools the page runs (chat/tools.js)
//   privacy    { hide(chat, provider, text), hideRequest(chat, provider, part), reveal(chat, text) }
//   view       paints the reply: start(turn), changed(turn) while it is written, done(turn), and versioned() when it
//              became a version of an earlier answer
export function configureSend(given) {
  const { tools, ...rest } = given;
  parts = { ...parts, ...rest };
  if (tools) setTools(tools);
}

// A message from the person joins the open chat, or starts a new one.
export function postMessage(text, files) {
  let chat = current();
  if (!chat) { chat = { id: uid(), title: (text || files[0].name).slice(0, 48), pinned: false, createdAt: Date.now(), updatedAt: Date.now(), messages: [] }; if (app.privateNext) { chat.private = true; app.privateNext = false; } const pid = app.draftProject || app.filterProject; if (pid && projectById(pid)) chat.projectId = pid; app.draftProject = null; app.chats.push(chat); app.currentId = chat.id; }
  const content = files.map(f => f.block);
  if (text) content.push({ type: 'text', text });
  chat.messages.push({ role: 'user', content });
  return chat;
}

// The answer to that message: one reply, unless a feature answers it its own way.
export async function answer(chat) {
  for (const take of parts.takeover) { const busy = take(chat); if (busy) { await busy; return; } }
  await runAssistant(chat);
}

// The last answer once more: the new reply becomes the next version of that answer (chat/versions.js).
export async function retry(chat, options) {
  if (app.streaming) return;
  const last = chat.messages[chat.messages.length - 1];
  if (!last || last.role !== 'assistant') { await runAssistant(chat, options); return; }
  const at = chat.messages.length - 1, keep = last.versions ? last.versions.slice() : [];
  keep[last.versions ? last.vi : 0] = tailFrom(chat, at); chat.messages.pop();
  await runAssistant(chat, options);
  const nm = chat.messages[at];
  if (nm && nm.role === 'assistant') { keep.push([stripV(nm)]); chat.messages[at] = { ...stripV(nm), versions: keep, vi: keep.length - 1 }; saveChats(); parts.view.versioned(); }
}

// One reply to the chat as it stands.
export async function runAssistant(chat, options = {}) {
  const turn = begin(chat, options);
  parts.view.start(turn);
  await runTurn(turn, { prepare: parts.prepare, system: parts.system, send: talk, failed, finish: [stopWriting, ...parts.finish, keepReply], after: parts.after });
}

// The reply joins the chat, empty, and is written from now on: until it is done, the composer can only stop it.
function begin(chat, options) {
  const history = chat.messages.slice(), latest = plainText(history[history.length - 1] || { content: [] });
  const msg = { role: 'assistant', content: [{ type: 'text', text: '' }], provider: S.provider, model: S.model, pending: true, steps: [], sources: [] };
  chat.messages.push(msg); chat.updatedAt = Date.now();
  const controller = new AbortController();
  app.streaming = { controller, chatId: chat.id };
  const { privacy, view } = parts;
  const turn = { chat, options, msg, history, latest, signal: controller.signal, provider: S.provider, model: S.model, level: 3, routed: false, routeWeb: false,
    sendChat: chat, lean: false, web: false, connectors: [], planNote: '', notes: {}, system: '', tools: [],
    queue: () => view.changed(turn), step: st => { msg.steps.push(st); turn.queue(); return st; },
    hide: (text, prov = turn.provider) => privacy.hide(chat, prov, text), hideRequest: part => privacy.hideRequest(chat, turn.provider, part), reveal: text => privacy.reveal(chat, text) };
  return turn;
}

// Stopped by the person, or failed: the reply says so.
function failed(turn, e) {
  if (e.name === 'AbortError') turn.msg.stopped = true; else turn.msg.error = explain(e, turn.provider);
}

// The first and the last of the finishing steps: the reply is no longer being written, and what is left of it is kept.
function stopWriting(turn) {
  delete turn.msg.pending; app.streaming = null; turn.chat.updatedAt = Date.now();
}
function keepReply(turn) {
  const { msg } = turn;
  msg.steps.forEach(st => { st.done = true; }); if (!msg.steps.length) delete msg.steps; if (!msg.sources.length) delete msg.sources;
  if (msg.usage && !msg.usage.in && !msg.usage.out) delete msg.usage;
  saveChats();
  parts.view.done(turn);
}
