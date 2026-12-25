// The secrets among the settings: the keys, the connectors, the memory, the names the privacy mask found in your own
// texts (features/mask.js) and the saved passwords. With encryption on they are kept and sent sealed, and the settings
// that stay readable carry them empty. This is the one place that says which they are.

// The functions below each name every secret, in the same order; a secret added later goes into all of them.
// (core/settings.js empties the keys once more when it reads settings with encryption on. Settings are only ever
// stored with every secret empty, so a new secret needs nothing there.)
// The names the privacy mask found (maskSeen) come only where the settings or the vault have them: they come about once
// the mask has read your own texts, and settings without them come out as they did before there were any. Like the
// memory, they are left as they are when the vault has none.
// Saved passwords (core/passwords.js) come next, and only where the settings or the vault already have them: they exist
// only while encryption is on, and settings without them come out exactly as they did before there were any. They are
// the one secret core/settings.js also drops from settings without a lock, and sync merges them item by item.
// What a settings merge kept aside (S.asides: a key's full value, an instruction) comes after them, only where the settings
// or the vault have it: with encryption on it is sealed with the secrets (SYNC-DESIGN 4.1), so that it survives a reload,
// is gone from a locked page and is never written readable; a vault without it leaves the asides of the settings as they
// are, and those of another device's vault join them by id (core/sync.js keepAside).
// Last come the addresses the keys are sent to: of the local model, and of the AIs added by their address (the list of
// them). They are no secret, so the readable settings keep them as they are: a locked device and an older version of
// the app read them there. But they are sealed with the keys as well, where the settings have them, and a device that
// opens the vault takes them from there. So whoever can change the readable settings on the server without the
// passphrase cannot have the keys, or what only goes to the local model, sent to an address of theirs. A vault without
// them (sealed by an older version) leaves the addresses as they are: sync keeps those of this device, and sends the
// settings up again so that the vault on the server gets them (core/sync-merge.js, core/sync.js).
export const addressesIn = s => ({ ...('localUrl' in s ? { localUrl: s.localUrl } : {}), ...('services' in s ? { services: s.services } : {}) });
const addressesFrom = vault => ({ ...(typeof vault.localUrl === 'string' ? { localUrl: vault.localUrl } : {}),
  ...(Array.isArray(vault.services) ? { services: vault.services } : {}) });
// Was the vault sealed with the addresses? One that an older version sealed was not.
export const hasAddresses = vault => Object.keys(addressesFrom(Object(vault))).length > 0;

// The secrets of the settings s, as they are, and the addresses they are sent to.
export const secretsIn = s => ({ keys: s.keys, localKey: s.localKey, connectors: s.connectors, memory: s.memory,
  ...('maskSeen' in s ? { maskSeen: s.maskSeen } : {}), ...('passwords' in s ? { passwords: s.passwords } : {}), ...('asides' in s ? { asides: s.asides } : {}), ...addressesIn(s) });
// What the readable settings carry in their place. The memory keeps its switch: that it is on or off is no secret. The
// addresses stay as they are.
export const emptySecrets = s => ({ keys: {}, localKey: '', connectors: [], memory: { on: s.memory.on, items: [] },
  ...('maskSeen' in s ? { maskSeen: {} } : {}), ...('passwords' in s ? { passwords: { items: [], gone: [] } } : {}), ...('asides' in s ? { asides: [] } : {}) });
// What an opened vault gives: each secret as the vault has it, or empty where the vault has nothing that can be used.
// The memory, the names of the mask and the saved passwords are left out when the vault has none, so that those the
// settings have stay; so is
// an address, when the vault has no address of the local model or no list of added AIs.
export const secretsFrom = vault => ({ keys: vault.keys || {}, localKey: vault.localKey || '',
  connectors: Array.isArray(vault.connectors) ? vault.connectors : [], ...(vault.memory ? { memory: vault.memory } : {}),
  ...(isStore(vault.maskSeen) ? { maskSeen: vault.maskSeen } : {}),
  ...('passwords' in Object(vault) ? { passwords: tidyPasswords(vault.passwords) } : {}), ...(Array.isArray(Object(vault).asides) ? { asides: vault.asides } : {}), ...addressesFrom(vault) });
// The names of the privacy mask are kept as an object, by the mark of a text; anything else cannot be used.
const isStore = x => !!x && typeof x === 'object' && !Array.isArray(x);

export const withoutSecrets = s => ({ ...s, ...emptySecrets(s) });

// Saved passwords as the app works with them: a list of items and a list of deletions ({ id, at }), each an object with
// an id of its own. A vault from another device or an older version may hold anything; what cannot be used is left out.
const usable = list => Array.isArray(list) ? list.filter(x => !!x && typeof x === 'object' && typeof x.id === 'string' && x.id !== '') : [];
export const tidyPasswords = p => ({ items: usable(p && p.items), gone: usable(p && p.gone) });
