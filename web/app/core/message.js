// How a message is read: its answer, its reasoning, and the text the person typed without the files attached.
// Nothing here touches the screen or what is stored, so the request formats and the tests can use it as it is.
export const splitThink = t => { const m = t.match(/^\s*<think>([\s\S]*?)(?:<\/think>\s*|$)/i); return m ? { think: m[1].trim(), text: t.slice(m[0].length) } : { think: '', text: t }; };
// A message from elsewhere (a copy of a chat that another page or a server wrote) may hold no list of blocks, or blocks
// that are not objects: it is read as far as it can be, so that it cannot stop the search or the drawing of a chat.
const blocks = m => m && Array.isArray(m.content) ? m.content.filter(b => b && typeof b === 'object') : [];
const textOf = b => typeof b.text === 'string' ? b.text : '';
const rawText = m => blocks(m).map(textOf).join('');
export const answerOf = m => splitThink(rawText(m)).text;               // some local models write <think>…</think> into the reply itself
export const reasoningOf = m => (m && m.reasoning) || splitThink(rawText(m)).think;
export const plainText = m => blocks(m).filter(b => b.type === 'text' && !b.fileName && typeof b.text === 'string').map(b => b.text).join('\n');
// A long text pasted into the message box goes as an attachment of its own, 'Pasted text.txt' (then 'Pasted text 2.txt'
// …; ui/events.js pasted, ui/attachments.js addFiles): a text block with that name, the text wrapped as every attached
// text is, and pasted: true on it. A question sent before the block said pasted is known by the name the paste gives, when
// its block has no pasted key at all: a file attached as a file under such a name (the chip of a pasted text downloads it
// as one) says pasted: false, and stays a file.
// pastedText gives the pasted text of such a block, or null for any other; ownText is what the person wrote in a message,
// the typed text and the texts they pasted, an empty line apart. The downloads, the search of the list of chats and a
// shared link read that; what goes to the model, the privacy mask and the drafts read the blocks as they are.
export const PASTED_NAME = /^Pasted text(?: \d+)?\.txt$/;
export function pastedText(b) {
  if (!b || typeof b !== 'object' || b.type !== 'text' || typeof b.text !== 'string' || typeof b.fileName !== 'string' || !b.fileName) return null;
  if (b.pasted !== true && !(b.pasted === undefined && PASTED_NAME.test(b.fileName))) return null;
  const head = `<file name="${b.fileName}">\n`, tail = '\n</file>';
  if (b.text.length < head.length + tail.length || !b.text.startsWith(head) || !b.text.endsWith(tail)) return null;
  return b.text.slice(head.length, b.text.length - tail.length);
}
export const ownText = m => [plainText(m), ...blocks(m).map(pastedText).filter(t => t !== null)].filter(Boolean).join('\n\n');
