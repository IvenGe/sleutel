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
