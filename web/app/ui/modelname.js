// The name of the chosen model and of the effort, on the button below the message box.
import { $ } from '../core/dom.js';
import { EFFORTS, PROVIDERS } from '../core/providers.js';
import { S } from '../core/settings.js';
import { modelName } from '../chat/models.js';

export function paintModel() {
  const name = S.model ? modelName(S.provider, S.model) : 'No model found', effort = (EFFORTS.find(e => e.id === S.effort) || EFFORTS[1]).label;
  $('modelName').textContent = name;
  // On the smallest phones the button shows a Claude model without the word Claude, so that the rest stands whole
  // (index.html #modelName[data-short]); the text of the button, its name for a screen reader and the model menu keep the
  // whole name.
  const short = S.provider === 'anthropic' && name.startsWith('Claude ') ? name.slice(7) : '';
  if (short) $('modelName').dataset.short = short; else delete $('modelName').dataset.short;
  $('effortName').textContent = effort;
  // The button shows the model and the effort; read out, it also says which service runs the model and what it does.
  const service = S.model && PROVIDERS[S.provider] ? ` (${PROVIDERS[S.provider].name})` : '';
  $('modelBtn').setAttribute('aria-label', `Model: ${name}${service}, effort ${effort}. Change model`);
}
