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
