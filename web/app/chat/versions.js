// Versions of a conversation: an earlier answer or an edited question keeps its own branch. Only the rules are here:
// nothing in this module paints, saves or sends, so it is tested without a page (test/unit/versions.test.js).
// A message with versions carries `versions`, one tail of the conversation per version, and `vi`, the one that is shown.

export const stripV = m => { const { versions, vi, ...rest } = m; return rest; };
export const tailFrom = (chat, i) => chat.messages.slice(i).map((m, k) => k === 0 ? stripV(m) : m);
export function setTail(chat, i, versions, vi) { chat.messages = [...chat.messages.slice(0, i), { ...versions[vi][0], versions, vi }, ...versions[vi].slice(1)]; }
// A new version from message i on: what is there now is kept as a version, and newTail becomes the one that is shown.
export function branchAt(chat, i, newTail) {
  const cur = chat.messages[i], versions = cur.versions ? cur.versions.slice() : [];
  versions[cur.versions ? cur.vi : 0] = tailFrom(chat, i);
  versions.push(newTail); setTail(chat, i, versions, versions.length - 1);
}
// One version back (dir -1) or on (dir 1) for message i; at either end it stays on the version it shows.
export function stepVersion(chat, i, dir) {
  const cur = chat.messages[i], versions = cur.versions.slice();
  versions[cur.vi] = tailFrom(chat, i);
  setTail(chat, i, versions, Math.max(0, Math.min(versions.length - 1, cur.vi + dir)));
}
// What the switch under a message has to say, or null for a message that has only one version.
export const versionsOf = m => !m.versions || m.versions.length < 2 ? null
  : { label: `${m.vi + 1}/${m.versions.length}`, first: m.vi === 0, last: m.vi === m.versions.length - 1 };
// A question after it was edited: the new text, with the files that were attached to it (and the texts pasted into it,
// which are attachments of their own). Without a text (a question of a pasted text or a file, sent again as it was) it
// holds those blocks alone: no empty text block goes to the model.
export const editedQuestion = (m, text) => ({ role: 'user', content: [...m.content.filter(b => b.fileName), ...(text ? [{ type: 'text', text }] : [])] });
// A reply after the person edited it (ui/versions.js editReply): one text block of their text, and when they edited it
// (edited, which the row under it shows as 'Edited by you' and which travels with the message). What belonged to how it
// was written goes: the answers of other models, an error, a Stop, a cut-off, the marks of a reply in the making and what
// the privacy mask read of it; its steps, sources, service, model and tokens stay. It was paid for with its original
// version, which branchAt keeps as version 1: copied keeps it out of what the chat cost (core/prices.js chatTotal
// counts every version). The mask reads it for names as the person's own text (masked: false, features/mask.js
// cameMasked), as it goes to the service with the next message as any history does.
// The reply of a run of a scheduled task loses the task's mark too: the edited reply holds the person's words, so the
// server's cut of old runs (api/lib/tasks.js withoutOldRuns) keeps it and its question, as it keeps a reply asked again
// with Retry, and so does the page's (core/sync-rules.js withoutCutRuns). What the mark told stays with it: it read the
// web unless the task searched nothing (web: true, as features/memory.js and paired/run.js read a task's reply), and
// the tokens of the run, which the server counted and the page never priced (core/prices.js), go with the mark, so that
// the row under it does not show a price as if this device had paid.
const OF_WRITING = ['versions', 'vi', 'compare', 'error', 'stopped', 'stopReason', 'pending', 'unfinished', 'namesRead', 'task'];
export function editedReply(m, text, now = Date.now()) {
  const out = { ...m };
  for (const k of OF_WRITING) delete out[k];
  if (m.task) { delete out.usage; if (m.web !== false) out.web = true; }
  return { ...out, content: [{ type: 'text', text }], edited: now, copied: true, masked: false };
}
// What a branch takes from its chat besides the messages (keep: fields of the chat, copied in this order), what the
// copied messages lose (drop: fields of a message), and what marks them as copies (mark: fields set to true on each).
// The features that keep state there decide, so main.js hands the names over.
let branchFields = { keep: [], drop: [], mark: [] };
export function setBranchFields(fields) { branchFields = { keep: [], drop: [], mark: [], ...fields }; }
// A branch of a chat: a new chat with the messages up to and including index i, as they are shown now. The copies
// lose their other versions; a reply that is still being written is left out.
export function branchOf(chat, i, id, now) {
  const messages = chat.messages.slice(0, i + 1).filter(m => !m.pending).map(m => {
    const c = JSON.parse(JSON.stringify(stripV(m)));
    branchFields.drop.forEach(k => delete c[k]); branchFields.mark.forEach(k => { c[k] = true; });
    return c;
  });
  const nc = { id, title: ('Branch of ' + String(chat.title || 'chat').replace(/^(Branch of )+/, '')).slice(0, 60), pinned: false, createdAt: now, updatedAt: now, messages, branchOf: chat.id };
  branchFields.keep.forEach(k => { if (chat[k] != null) nc[k] = JSON.parse(JSON.stringify(chat[k])); });
  return nc;
}
