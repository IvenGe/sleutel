// What the three request formats have in common: reading the arguments of a tool call, showing them, a file as a
// data URL, and one whole answer.
export const same = x => x;
export const pretty = v => { try { return JSON.stringify(typeof v === 'string' ? JSON.parse(v) : v, null, 2).slice(0, 3000); } catch { return String(v || '').slice(0, 3000); } };
// The arguments of a tool call as the model wrote them. What is no JSON counts as no arguments at all.
export const parseArgs = text => { let input = {}; try { input = JSON.parse(text || '{}'); } catch {} return input; };
// A call of a tool that the page runs is shown as a command, with the private values the mask took out put back.
export const commandStep = () => ({ t: 'cmd', command: '' });
export const showCommand = (st, input, unmask) => { st.command = unmask(String(input.command || '')); };
export const dataUrl = source => `data:${source.media_type};base64,${source.data}`;
// One whole answer, read the way the page has always read it, whatever format the question went out in: a service, or
// a gateway in front of it, may answer in the shape of the other. The text of the first choice, or else of the text
// blocks; the tokens under the names of either. A quick question (the name of a chat) has always taken the text of
// every block, typed or not.
export const firstChoice = j => (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
export function wholeAnswer(j, quick) {
  const u = j.usage || {};
  const text = quick ? (j.choices ? [{ text: firstChoice(j) }] : j.content || []).map(b => b.text || '').join('')
    : j.choices ? firstChoice(j) : (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  return { text, usage: { in: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) || u.prompt_tokens || 0, out: u.output_tokens || u.completion_tokens || 0 } };
}
