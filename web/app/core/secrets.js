// The secrets among the settings: the keys, the connectors and the memory. With encryption on they are kept and
// sent sealed, and the settings that stay readable carry them empty. This is the one place that says which they are.

export const secretsIn = s => ({ keys: s.keys, localKey: s.localKey, connectors: s.connectors, memory: s.memory });
// The memory keeps its switch: that it is on or off is no secret.
export const withoutSecrets = s => ({ ...s, keys: {}, localKey: '', connectors: [], memory: { on: s.memory.on, items: [] } });
