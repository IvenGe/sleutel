// Saved passwords, notes and sandbox secrets: the one way the rest of the app reads and changes them. They exist only
// while encryption is on, and are only ever kept and sent sealed (core/secrets.js); sync merges them item by item.
import { app } from './app.js';
import { S } from './settings.js';
import { saveSettings } from './save.js';
import { tidyPasswords } from './secrets.js';

// An item: { id, kind, name, url, user, pass, note, totp, env, updatedAt }. kind is 'login', 'note' or 'secret' (a
// sandbox secret: name is the variable, pass its value, env where it is given). Text fields that are empty are left out.
const KINDS = ['login', 'note', 'secret'], FIELDS = ['name', 'url', 'user', 'pass', 'note', 'totp', 'env'];
// env of a sandbox secret that is given to every environment ('' or none: given to none yet).
export const ALL_ENVS = '*';
// Text that a message may hold without being asked about: shorter saved passwords and keys would match too much.
const SHORTEST = 6;

// Can passwords be kept? Only while encryption is on and unlocked: they are never kept readable, and an item put while
// the app is locked would be lost when it is unlocked.
export const canKeep = () => !!S.lock && !!app.vaultKey;
// The store as it is, in shape; empty when there is none, and while passwords cannot be kept: whatever S may hold then
// (a sync that ended as encryption was turned off or the app was locked) is never served.
const stored = () => tidyPasswords(canKeep() ? S.passwords : null);
// A copy of an item for the caller, who changes items only through putItem.
const copyOf = x => ({ ...x });
// The saved items, of one kind or of every kind, as copies, in their order.
export const listItems = kind => stored().items.filter(x => !kind || x.kind === kind).map(copyOf);
export const itemCount = kind => stored().items.filter(x => !kind || x.kind === kind).length;

// An item as it is kept: the kind, the text fields that have a value, the id and the time of this change.
function shaped(given, id, updatedAt) {
  const item = { id, kind: KINDS.includes(given.kind) ? given.kind : 'login' };
  for (const f of FIELDS) { const v = given[f]; if (typeof v === 'string' ? v !== '' : typeof v === 'number') item[f] = String(v); }
  item.updatedAt = updatedAt;
  return item;
}
// Keeps a list of items in one save (an import). An item with the id of one that is kept replaces it (an edit); any
// other item is added with a new id. Each gets updatedAt = now, or just after the version it replaces when this
// device's clock is behind the one that made that version: an edit always wins over what it edits when devices merge.
// Gives copies of the items as kept, or false without encryption (nothing is kept then).
export function putItems(list) {
  if (!canKeep()) return false;
  const { items, gone } = stored(), now = Date.now(), at = new Map(items.map((x, i) => [x.id, i])), kept = [];
  for (const given of list) {
    if (!given || typeof given !== 'object') continue;
    const i = at.get(given.id), was = i === undefined ? null : items[i];
    const item = shaped(given, was ? was.id : crypto.randomUUID(), was ? Math.max(now, (Number(was.updatedAt) || 0) + 1) : now);
    if (was) items[i] = item; else { at.set(item.id, items.length); items.push(item); }
    kept.push(copyOf(item));
  }
  if (!kept.length) return kept;
  S.passwords = { items, gone: gone.filter(g => !at.has(g.id)) };
  saveSettings();
  return kept;
}
// Keeps one item (see putItems): a copy of it as kept, or false without encryption.
export const putItem = item => { const kept = putItems([item]); return kept && kept[0]; };
// Deletes an item, and keeps a note of the deletion ({ id, at }) so that other devices delete it too when they merge;
// the note is never older than the version it deletes. False when it is not here or without encryption.
export function dropItem(id) {
  const { items, gone } = stored(), was = items.find(x => x.id === id);
  if (!canKeep() || !was) return false;
  S.passwords = { items: items.filter(x => x !== was), gone: [...gone.filter(g => g.id !== id), { id, at: Math.max(Date.now(), Number(was.updatedAt) || 0) }] };
  saveSettings();
  return true;
}
// Only for turning encryption off: every saved password goes, without notes of the deletions (the settings without a
// lock delete them on the other devices) and without a save: the caller saves once encryption is off. Gives how many
// went, also when the lock or the key is already gone.
export function dropAllPasswords() { const n = tidyPasswords(S.passwords).items.length; delete S.passwords; return n; }

// The sandbox secrets given to an environment (envId) or to every environment, as [{ name, value }].
export const secretsFor = envId => stored().items.filter(x => x.kind === 'secret' && x.name && (x.env === ALL_ENVS || (!!envId && x.env === envId)))
  .map(x => ({ name: x.name, value: x.pass || '' }));
// The keys Sleutel uses: those of the AI services, of the local model and of the connectors.
const keysInUse = () => [...Object.values(S.keys || {}), S.localKey, ...(Array.isArray(S.connectors) ? S.connectors.map(c => c && c.token) : [])];
// Does this text hold a saved password ('password') or a key Sleutel uses ('key')? null when it holds neither. Never
// says which one, nor its value.
export function secretIn(text) {
  const holds = v => typeof v === 'string' && v.length >= SHORTEST && text.includes(v);
  if (typeof text !== 'string' || !text) return null;
  if (stored().items.some(x => holds(x.pass))) return 'password';
  return keysInUse().some(holds) ? 'key' : null;
}

// Text as base64, as a program in the sandbox would write it (UTF-8).
const base64Of = t => { let s = ''; for (const b of new TextEncoder().encode(t)) s += String.fromCharCode(b); return btoa(s); };
// The forms a value may take in what a program prints: as it is, and as base64 (of the value, and of the value with
// the newline that echo adds), with and without the = at the end.
function formsOf(value) {
  const forms = new Set([value]);
  for (const b of [base64Of(value), base64Of(value + '\n')]) { forms.add(b); forms.add(b.replace(/=+$/, '')); }
  return [...forms].filter(Boolean);
}
const escaped = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The text with each value of the list ([{ name, value }], see secretsFor) and its base64 form replaced by
// '[secret NAME]', in one pass. The longest forms are tried first, so that a value that holds another is hidden whole.
export function maskSecrets(text, list) {
  if (typeof text !== 'string' || !Array.isArray(list)) return text;
  const masks = new Map();
  for (const s of list) if (s && typeof s.value === 'string' && s.value) for (const form of formsOf(s.value)) if (!masks.has(form)) masks.set(form, `[secret ${s.name}]`);
  if (!masks.size) return text;
  const forms = [...masks.keys()].sort((a, b) => b.length - a.length);
  return text.replace(new RegExp(forms.map(escaped).join('|'), 'g'), form => masks.get(form));
}
