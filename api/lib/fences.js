'use strict';
// The blocks a reply ends with (```memory, ```forget), for the answer of a scheduled task (tasks.js), which is written
// without them. The twin of endBlocks in web/app/files/fences.js, in CommonJS: the API's image holds api/ only, so it
// cannot load the page's module. test/unit/server-fences.test.js keeps the two alike; change both or neither.
const FENCE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;

// The blocks of the given kinds a text ends with, and the text without them. Only blocks at the very end count, one after
// the other with nothing but empty lines between them: a block further up is part of what the text says (an answer may
// quote it from a page it read). A block of more than max lines with text is marked long. A last block that is not
// closed counts too, as the answer was cut off while it wrote it. kinds are the words after the fence ('memory',
// 'forget'); lines are the lines of a block with text, as they are. Without such blocks the text comes back as it was.
//   endBlocks('Noted.\n\n```memory\n- Lives in Ghent\n```', ['memory'])
//     -> { text: 'Noted.', blocks: [{ kind: 'memory', lines: ['- Lives in Ghent'] }] }
function endBlocks(text, kinds, max = 5) {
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

module.exports = { endBlocks };
