// How the text of a message is read: its plain words, and the thinking some models write into the reply itself.
// Nothing here touches the screen or what is stored, so the request formats and the tests can use it as it is.
export const splitThink = t => { const m = t.match(/^\s*<think>([\s\S]*?)(?:<\/think>\s*|$)/i); return m ? { think: m[1].trim(), text: t.slice(m[0].length) } : { think: '', text: t }; };
const rawText = m => m.content.map(b => b.text || '').join('');
export const answerOf = m => splitThink(rawText(m)).text;               // some local models write <think>…</think> into the reply itself
export const reasoningOf = m => m.reasoning || splitThink(rawText(m)).think;
export const plainText = m => m.content.filter(b => b.type === 'text' && !b.fileName).map(b => b.text).join('\n');
