// The secrets among the settings: the keys, the connectors and the memory. With encryption on they are kept and
// sent sealed, and the settings that stay readable carry them empty. This is the one place that says which they are.

// The three functions below each name every secret, in the same order; a secret added later goes into all three.
// (core/settings.js empties the keys once more when it reads settings with encryption on. Settings are only ever
// stored with every secret empty, so a new secret needs nothing there.)

// The secrets of the settings s, as they are.
export const secretsIn = s => ({ keys: s.keys, localKey: s.localKey, connectors: s.connectors, memory: s.memory });
// What the readable settings carry in their place. The memory keeps its switch: that it is on or off is no secret.
export const emptySecrets = s => ({ keys: {}, localKey: '', connectors: [], memory: { on: s.memory.on, items: [] } });
// What an opened vault gives: each secret as the vault has it, or empty where the vault has nothing that can be used.
// Only the memory is left out when the vault has none, so that the memory the settings have stays.
export const secretsFrom = vault => ({ keys: vault.keys || {}, localKey: vault.localKey || '',
  connectors: Array.isArray(vault.connectors) ? vault.connectors : [], ...(vault.memory ? { memory: vault.memory } : {}) });

export const withoutSecrets = s => ({ ...s, ...emptySecrets(s) });
