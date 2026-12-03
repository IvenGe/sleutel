// A notice board: one part of the app says that something happened, and the parts that asked to hear about it
// are told, in the order they asked. The teller does not know who listens.
const listeners = new Map();
export function on(name, fn) { if (!listeners.has(name)) listeners.set(name, []); listeners.get(name).push(fn); return () => { const l = listeners.get(name), i = l.indexOf(fn); if (i > -1) l.splice(i, 1); }; }
export function emit(name, ...args) { for (const fn of (listeners.get(name) || []).slice()) fn(...args); }
