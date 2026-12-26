// What the three request formats have in common: reading the arguments of a tool call, showing them, and a file
// as a data URL.
export const same = x => x;
export const pretty = v => { try { return JSON.stringify(typeof v === 'string' ? JSON.parse(v) : v, null, 2).slice(0, 3000); } catch { return String(v || '').slice(0, 3000); } };
// The arguments of a tool call as the model wrote them. What is no JSON counts as no arguments at all.
export const parseArgs = text => { let input = {}; try { input = JSON.parse(text || '{}'); } catch {} return input; };
// A call of a tool that the page runs is shown as a command, with the private values the mask took out put back.
export const commandStep = () => ({ t: 'cmd', command: '' });
export const showCommand = (st, input, unmask) => { st.command = unmask(String(input.command || '')); };
export const dataUrl = source => `data:${source.media_type};base64,${source.data}`;
// Turns that alternate: two neighbouring messages of the same role become one, join(earlier, later) making it (a new
// object; the list it came from is not changed). A service wants the person and the model to take turns, and a reply
// that came to nothing (stopped or failed before its first word) is left out of what is sent: the questions around it
// then go as one turn of the person, the last question last. Nothing is written in place of what is missing.
export const joinTurns = (list, join) => list.reduce((out, m) => {
  const prev = out[out.length - 1];
  if (prev && prev.role === m.role) out[out.length - 1] = join(prev, m); else out.push(m);
  return out;
}, []);
