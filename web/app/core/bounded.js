// A cache that stays small: what is costly to make and made again from the same input (the HTML of a reply, its
// highlighted code) is kept by that input, up to a number of entries and of characters, and what was used least
// recently goes first. Nothing here touches the page, so test/unit/bounded.test.js checks it without a browser.

// An entry counts its key and its value, in characters: a key here is often a whole text. A value that is no string
// counts as nothing, so that only maxEntries bounds it.
const charsOf = (k, v) => (typeof k === 'string' ? k.length : 0) + (typeof v === 'string' ? v.length : 0);

// gives { get(k), set(k, v), clear(), size }. get gives undefined for a key it does not hold (or no longer holds), and
// makes the entry the most recent; set replaces what the key held and makes it the most recent, then forgets the oldest
// entries until both limits hold again. An entry larger than maxChars on its own is not kept at all. clear forgets all.
export function bounded(maxEntries, maxChars) {
  const map = new Map();        // in the order of use: the first is the oldest
  let chars = 0;
  const drop = k => { chars -= charsOf(k, map.get(k)); map.delete(k); };
  return {
    get(k) {
      if (!map.has(k)) return undefined;
      const v = map.get(k); map.delete(k); map.set(k, v);
      return v;
    },
    set(k, v) {
      if (map.has(k)) drop(k);
      const n = charsOf(k, v);
      if (n > maxChars) return;
      map.set(k, v); chars += n;
      while (map.size > maxEntries || chars > maxChars) drop(map.keys().next().value);
    },
    clear() { map.clear(); chars = 0; },
    get size() { return map.size; },
  };
}
