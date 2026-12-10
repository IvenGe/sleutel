// Fenced code blocks in Markdown text. A reply that was stopped, or cut off at its length limit, while it wrote code
// ends inside one, and whatever is put after it in the same file (the next message of a chat) would be read as code.
const FENCE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;

// The fence that closes the code block the text ends inside of, or '' when the text ends outside every code block.
// It has the indent of the fence that opened the block, so that a block in a list item is closed inside that item: a
// fence further left would end the item and open a new block. A fence inside a quote ("> ```") is passed over: the
// quote ends at the first line without ">", and its code block with it.
export function openFence(text) {
  let open = null;
  for (const line of String(text || '').split('\n')) {
    const m = FENCE.exec(line.replace(/\r$/, '')); if (!m) continue;
    const [, indent, marks, rest] = m;
    // Inside a block only a fence of the same sign, at least as long and with nothing after it, closes it; a fence of
    // backticks that has a backtick after it is code within a line, not a fence.
    if (open) { if (marks[0] === open.marks[0] && marks.length >= open.marks.length && !rest.trim()) open = null; }
    else if (marks[0] === '~' || !rest.includes('`')) open = { indent, marks };
  }
  return open ? open.indent + open.marks : '';
}

// The text, with the code block it ends inside of closed.
export const closeFence = text => { const f = openFence(text); return f ? String(text).replace(/\n*$/, '\n') + f : text; };

// The blocks of the given kinds a text ends with, and the text without them: a reply ends with ```memory and ```forget
// to change what Sleutel remembers (features/memory.js). Only blocks at the very end count, one after the other with
// nothing but empty lines between them: a block further up is part of what the text says (a reply may quote it from a
// page it read). A block of more than max lines with text is marked long (features/memory.js asks before it uses
// one). A last block that is not closed counts too, as the reply was cut off while it wrote it. kinds are the words
// after the fence ('memory', 'forget'); lines are the lines of a block with text, as they are. Without such blocks the
// text comes back as it was.
//   endBlocks('Noted.\n\n```memory\n- Lives in Ghent\n```', ['memory'])
//     -> { text: 'Noted.', blocks: [{ kind: 'memory', lines: ['- Lives in Ghent'] }] }
export function endBlocks(text, kinds, max = 5) {
  const src = String(text ?? ''), lines = src.split('\n').map(l => l.replace(/\r$/, ''));
  // Every code block, with the line it opens on and the one it closes on (lines.length for one that is not closed).
  const all = []; let open = null;
  lines.forEach((line, i) => {
    const m = FENCE.exec(line); if (!m) return;
    const [, , marks, rest] = m;
    if (open) { if (marks[0] === open.marks[0] && marks.length >= open.marks.length && !rest.trim()) { all.push({ ...open, to: i }); open = null; } }
    else if (marks[0] === '~' || !rest.includes('`')) open = { from: i, marks, kind: (/^[a-z]+/i.exec(rest.trim()) || [''])[0].toLowerCase() };
  });
  if (open) all.push({ ...open, to: lines.length });
  const blank = i => !lines[i].trim();
  let end = lines.length;
  while (end > 0 && blank(end - 1)) end--;
  const blocks = [];
  for (let k = all.length - 1; k >= 0; k--) {
    const b = all[k], closed = b.to < lines.length;
    if (closed ? b.to !== end - 1 : b.from >= end) break;            // something other than this block comes after it
    const body = lines.slice(b.from + 1, closed ? b.to : end).filter(l => l.trim());
    if (!kinds.includes(b.kind)) break;
    blocks.unshift({ kind: b.kind, lines: body, ...(body.length > max ? { long: true } : {}) });
    end = b.from;
    while (end > 0 && blank(end - 1)) end--;
  }
  return blocks.length ? { text: lines.slice(0, end).join('\n').trimEnd(), blocks } : { text: src, blocks };
}
