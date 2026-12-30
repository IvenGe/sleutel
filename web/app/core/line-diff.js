// Which lines of a text another text added and removed: the canvas marks what a rewrite changed (features/canvas.js).
// It needs no page and imports nothing.

// The lines of a text. A line ends with \n or \r\n; a line end at the very end starts no line, so an empty text has none.
const linesOf = text => { if (!text) return []; const l = String(text).split(/\r?\n/); if (l[l.length - 1] === '') l.pop(); return l; };

// Past this many pairs of lines the middle of two texts is not compared line by line (it would take too long and too much
// memory): it is all removed, then all added. Within it the shorter side has at most 1,414 lines, which a Uint16Array of
// common lengths holds.
const PAIRS = 2000000;

// The lines of before and after, in order, each { kind, text }: 'same' in both, 'removed' from before, 'added' in after.
// The lines both start and end with are the same; the middle in between is compared by the longest run of lines the
// two share in the same order, and where a line was changed, the line removed comes before the line added in its place.
export function lineDiff(before, after) {
  const a = linesOf(before), b = linesOf(after), out = [];
  let s = 0, ea = a.length, eb = b.length;
  while (s < ea && s < eb && a[s] === b[s]) s++;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  for (let i = 0; i < s; i++) out.push({ kind: 'same', text: a[i] });
  const n = ea - s, m = eb - s;
  if (n && m && n * m <= PAIRS) {
    // L[i][j]: how many lines a[s+i..] and b[s+j..] share in order, filled from the end, so that the walk goes forward.
    const w = m + 1, L = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      L[i * w + j] = a[s + i] === b[s + j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    }
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[s + i] === b[s + j]) { out.push({ kind: 'same', text: a[s + i] }); i++; j++; }
      else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) out.push({ kind: 'removed', text: a[s + i++] });
      else out.push({ kind: 'added', text: b[s + j++] });
    }
    while (i < n) out.push({ kind: 'removed', text: a[s + i++] });
    while (j < m) out.push({ kind: 'added', text: b[s + j++] });
  } else {
    for (let i = s; i < ea; i++) out.push({ kind: 'removed', text: a[i] });
    for (let j = s; j < eb; j++) out.push({ kind: 'added', text: b[j] });
  }
  for (let i = ea; i < a.length; i++) out.push({ kind: 'same', text: a[i] });
  return out;
}

// How many lines a diff of lineDiff added and removed.
export function changes(diff) {
  let added = 0, removed = 0;
  for (const d of diff) { if (d.kind === 'added') added++; else if (d.kind === 'removed') removed++; }
  return { added, removed };
}
