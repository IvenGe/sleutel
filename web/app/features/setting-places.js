// Where the settings that features add while their modules load stand among the keys of the settings (S). main.js
// loads this module right after core/settings.js, so before any feature.
import { S } from '../core/settings.js';

// Six features add their settings while their modules load, so in the order the modules load in, and that order changes
// with every import. Their keys get their place here, in the order they always had, so that settings are stored and
// sent with their keys in the same order as before: sync tells by their text whether they changed here. Each feature
// fills in its own a moment later; a key without a value is not stored.
for (const k of ['voice', 'spend', 'sandbox', 'prompts', 'mask', 'council']) if (!(k in S)) S[k] = undefined;
