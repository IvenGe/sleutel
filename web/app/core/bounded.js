// A cache that stays small: what is costly to make and made again from the same input (the HTML of a reply, its
// highlighted code) is kept by that input, up to a number of entries and of characters, and what was used least
// recently goes first. Nothing here touches the page, so test/unit/bounded.test.js checks it without a browser.

// An entry counts its key and its value, in characters: a key here is often a whole text. A value that is no string
// counts as nothing, so that only maxEntries bounds it.
const charsOf = (k, v) => (typeof k === 'string' ? k.length : 0) + (typeof v === 'string' ? v.length : 0);

// gives { get(k), set(k, v), clear(), size }. get gives undefined for a key it does not hold (or no longer holds), and
// makes the entry the most recent; set replaces what the key held and makes it the most recent, then forgets the oldest
// entries until both limits hold again. An entry larger than maxChars on its own is not kept at all. clear forgets all.
// round, if given, says which round of use it is (a number that only grows: for ui/markdown.js, one draw of the
// thread). A round that uses more than fits would, by the rule above, put away for each new entry the oldest, which is
// what the next round asks for first, and find nothing then. So what this round used stays, and a new entry that does
// not fit with it is not kept: the next round finds the part that was kept. What only earlier rounds used goes first,
// as before, so the entries of another chat come in.
export function bounded(maxEntries, maxChars, round) {
  const map = new Map();        // key -> [value, round of its last use], in the order of use: the first is the oldest
  let chars = 0;
  const drop = k => { chars -= charsOf(k, map.get(k)[0]); map.delete(k); };
  const now = () => (round ? round() : undefined);
  return {
    get(k) {
      const e = map.get(k);
      if (!e) return undefined;
      map.delete(k); e[1] = now(); map.set(k, e);
      return e[0];
    },
    set(k, v) {
      if (map.has(k)) drop(k);
      const n = charsOf(k, v);
      if (n > maxChars) return;
      const r = now();
      map.set(k, [v, r]); chars += n;
      while (map.size > maxEntries || chars > maxChars) {
        const oldest = map.keys().next().value;
        // The rounds of the entries grow in their order: the oldest of this round means all are of this round.
        if (round && map.get(oldest)[1] === r) { drop(k); return; }
        drop(oldest);
      }
    },
    clear() { map.clear(); chars = 0; },
    get size() { return map.size; },
  };
}
